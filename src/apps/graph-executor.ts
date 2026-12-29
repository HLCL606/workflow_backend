/**
 * 工作流执行器。AppsService.finishRun 调用本文件最后的 executeGraph。
 * 执行器负责决定节点执行顺序、传递节点之间的数据，并通过 runtime 中的函数通知外部保存进度。
 * 本文件不直接读写数据库。
 *
 * 示例：开始 start-1 → LLM llm-1 → 结束 end-1。
 * 用户输入 { name: "阿良" }，LLM 提示词为「介绍 {{start-1.name}}」。
 * 开始节点输出 { name: "阿良" }；LLM 收到「介绍 阿良」；结束节点把 LLM 的回答作为整次运行的结果。
 */
import type { Graph, GraphNodeType } from './graph.schemas.js';
import { isCatalogModel } from '../credentials/provider-catalog.js';

// 表示一个普通对象：键是字符串，值暂时不确定类型。type 只在编译时检查，编译后会删除。
export type JsonObject = Record<string, unknown>;

// 执行器需要外部提供的能力。AppsService.finishRun 创建这个对象并传给 executeGraph。
// 测试时可以传入模拟函数，这样不用真的请求 DeepSeek 或数据库。
export type LlmRuntime = {
  getApiKey: (provider: string) => Promise<string | null>; // 取出当前空间的明文 Key
  complete: (input: {
    apiKey: string;
    model: string;
    prompt: string;
    thinking?: boolean; // 这个节点要不要打开思考。不传按关闭处理
    // executeNode 把这个函数交给模型调用方；模型每返回一片内容，就调用它并传入 progress
    onProgress?: (progress: {
      text: string; // 到目前为止的完整回答
      reasoning: string | null; // 到目前为止的完整思维链
      deltaText?: string; // 这一次新增的回答；测试里的模拟调用可以不传
      deltaReasoning?: string; // 这一次新增的思维链
    }) => void | Promise<void>;
  }) => Promise<{ text: string; reasoning: string | null }>; // 最终回答和思维链分开返回
  // AppsService 传入保存进度的函数；执行器在节点开始、生成内容、结束时调用它
  onNodeEvent?: (event: NodeExecResult) => void | Promise<void>;
};

export type NodeExecResult = {
  nodeId: string; // 画布上这个节点的 id，例如 llm-1
  nodeType: GraphNodeType; // 节点类型：start、template、llm 或 end
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'; // 运行中、成功、失败
  input: JsonObject; // 节点开始时拿到的输入
  output: JsonObject | null; // 节点输出；失败时可能保存已经生成的一部分内容
  error: string | null; // 失败原因；没有失败时为 null
  // 只在模型生成过程中附带，供以后实时推送使用，不写进节点输出
  delta?: {
    text: string; // 这一次新增的回答
    reasoning: string; // 这一次新增的思维链
  };
};

// executeGraph 执行完整张图后，返回给 AppsService.finishRun 的结果
export type GraphExecResult = {
  ok: boolean; // true：整张图执行成功；false：有节点失败
  output: JsonObject | null; // 结束节点的输出；失败时为 null
  error: string | null; // 失败原因
  nodes: NodeExecResult[]; // 已执行节点的最终记录
};

// 只认 {{start-1.name}} 这种写法：节点 id . 字段名
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
// 用来发现旧写法 {{name}}，避免它被原样留在结果里
const ANY_PLACEHOLDER = /\{\{\s*[^}]+\s*\}\}/g;

/**
 * renderTemplate 找到变量值后调用这里，把值转换成能拼进文本的字符串。
 * name：完整变量名，例如 start-1.name，用于生成错误提示。
 * value：从变量池中取到的实际值。unknown 表示还不知道它是什么类型，需要逐个判断。
 */
function stringifyVar(name: string, value: unknown): string {
  if (value === undefined) {
    throw new Error(`缺少变量：${name}`);
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  throw new Error(`变量 ${name} 不能转成文本`);
}

/**
 * 把模板或 LLM 提示词中的变量替换成实际内容。
 * template：用户在节点里填写的原文，例如「你好，{{start-1.name}}」。
 * pool：已完成节点的输出，例如 { "start-1": { name: "阿良" } }。
 * 返回替换后的字符串，例如「你好，阿良」。
 */
function renderTemplate(template: string, pool: JsonObject): string {
  // 替换模板中的变量
  // replace 会找出每一处匹配的变量，并调用传入的函数。
  // _match 是完整匹配内容 {{start-1.name}}，这里用不到；nodeId 是 start-1；field 是 name。
  // 这个函数返回的字符串会替换掉原来的那一处变量。
  const rendered = template.replace(PLACEHOLDER, (_match, nodeId: string, field: string) => {
    const nodeOutput = pool[nodeId]; // 从变量池取出节点输出
    if (nodeOutput === undefined || typeof nodeOutput !== 'object' || nodeOutput === null) {
      throw new Error(`缺少变量：${nodeId}.${field}`);
    }
    return stringifyVar(`${nodeId}.${field}`, (nodeOutput as JsonObject)[field]);
  });

  // 旧的 {{name}} 不会被上面的规则替换。这里直接失败，避免看起来像运行成功
  const leftover = rendered.match(ANY_PLACEHOLDER); // 检查是否还有未替换的变量
  if (leftover) {
    throw new Error('变量必须写成 {{节点id.字段}}，例如 {{start-1.name}}');
  }

  return rendered; // 返回渲染后的模板
}

/**
 * 执行画布上的一个节点，返回这个节点的输出。
 * node：要执行的节点及其配置。
 * input：这个节点的输入，开始节点用它接收用户填写的内容。
 * pool：之前已完成节点的输出，按节点 id 存放，用来替换提示词里的变量。
 * runtime：AppsService 提供的取密钥、调用模型和通知进度的方法。
 * onPartialOutput：executeGraph 传入的函数，用来记住 LLM 已经生成的内容，失败时可以保留。
 */
async function executeNode(
  node: Graph['nodes'][number],
  input: JsonObject,
  pool: JsonObject,
  runtime?: LlmRuntime,
  onPartialOutput?: (output: JsonObject) => void,
): Promise<JsonObject> {
  if (node.type === 'start') {
    // 开始节点：复制一份用户输入作为它的输出。...input 会把 input 中的字段展开到一个新对象里。
    return { ...input };
  }

  if (node.type === 'template') {
    return { text: renderTemplate(node.data.template ?? '', pool) };
  }

  if (node.type === 'llm') {
    if (!runtime) {
      throw new Error('LLM 运行环境未准备好');
    }

    // 从画布上保存的 LLM 节点配置中读取供应商、模型和提示词。
    const provider = node.data.provider;
    const model = node.data.model;
    const prompt = node.data.prompt?.trim();

    if (!provider) {
      throw new Error('LLM 节点还没选择供应商');
    }
    if (!model) {
      throw new Error('LLM 节点还没选择模型');
    }
    if (!prompt) {
      throw new Error('LLM 节点还没填写提示词');
    }
    if (!isCatalogModel(provider, model)) {
      throw new Error('LLM 节点使用了不支持的模型');
    }

    // 调用 AppsService 提供的 getApiKey，传入当前节点的供应商；等待它返回解密后的 Key。
    const apiKey = await runtime.getApiKey(provider);
    if (!apiKey) {
      throw new Error('请先在设置里配置 DeepSeek Key');
    }

    // prompt 里可以写 {{start-1.query}}，这里替换成变量池里的值
    const rendered = renderTemplate(prompt, pool);
    // 调用 AppsService 提供的 complete，实际会进入 deepseek.client.ts 的 callDeepSeekChat。
    // await 会等到模型完整生成结束；等待期间，模型每返回一片内容仍会调用下面的 onProgress。
    const result = await runtime.complete({
      apiKey,
      model,
      prompt: rendered,
      thinking: node.data.thinking === true,
      onProgress: async (progress) => {
        // progress 是 DeepSeek 调用函数刚收到一片内容后传进来的
        const partialOutput: JsonObject = { text: progress.text, reasoning: progress.reasoning };
        // 先记在内存里。即使下面保存失败，节点失败时也能带回这部分内容
        onPartialOutput?.(partialOutput);
        // 生成过程中先交出已经收到的内容。思维链仍只放在这个节点上
        const event: NodeExecResult = {
          nodeId: node.id,
          nodeType: node.type,
          status: 'RUNNING',
          input: pool,
          output: partialOutput,
          error: null,
        };
        if (progress.deltaText !== undefined || progress.deltaReasoning !== undefined) {
          // 模型调用方提供了新增片段时，把片段一起交给 AppsService
          event.delta = {
            text: progress.deltaText ?? '',
            reasoning: progress.deltaReasoning ?? '',
          };
        }
        // 把当前节点事件交给 AppsService，最终由 RunProgressWriter 保存；等待保存逻辑处理完再继续。
        await runtime.onNodeEvent?.(event);
      },
    });
    // text 给后面节点引用。reasoning 只留在这个节点的运行结果里展示
    return { text: result.text, reasoning: result.reasoning };
  }

  if (node.type === 'end') {
    const previous = Object.values(pool).at(-1); // 取出刚刚跑完的上一个节点输出
    if (previous && typeof previous === 'object' && previous !== null) {
      const output = { ...(previous as JsonObject) };
      // 思维链只留在 LLM 节点日志里。结束输出继续只给最终结果
      if (typeof output.text === 'string' && 'reasoning' in output) {
        delete output.reasoning;
      }
      return output;
    }
    return { ...input };
  }

  return { ...input };
}
/**
 * 执行整张工作流图。由 AppsService.finishRun 调用。
 * graph：这次运行启动时保存的画布，包含节点和连线。
 * input：用户这次填写的输入，默认是空对象。
 * runtime：AppsService 提供的取 Key、调用模型、保存节点事件的函数。
 * 返回 GraphExecResult，AppsService 根据其中的 ok 更新整次运行的状态。
 */
export async function executeGraph(
  graph: Graph, //图
  input: JsonObject = {}, //节点输入
  runtime?: LlmRuntime, //运行时注入的类型
): Promise<GraphExecResult> {
  // 把节点数组转换成 Map，之后可以用节点 id 直接找到节点对象。
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  // 例如连线 start-1 → llm-1：
  // incoming.get("llm-1") 得到 ["start-1"]，表示 llm-1 前面有哪些节点。
  // outgoing.get("start-1") 得到 ["llm-1"]，表示 start-1 后面连接哪些节点。
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();

  // 先给每个节点准备两个空数组，后面遍历连线时再往里添加。
  for (const node of graph.nodes) {
    incoming.set(node.id, []); //入边
    outgoing.set(node.id, []); //出边
  }

  for (const edge of graph.edges) {
    // edge.source 是连线起点，edge.target 是连线终点。
    // ! 告诉 TypeScript 这里一定能取到数组；它只影响编译检查，运行时不会额外检查。
    incoming.get(edge.target)!.push(edge.source);
    outgoing.get(edge.source)!.push(edge.target);
  }

  const start = graph.nodes.find((node) => node.type === 'start'); //开始节点
  if (!start) {
    throw new Error('缺少开始节点');
  }

  const outputs = new Map<string, JsonObject>(); // 已成功节点的输出，供后面的节点读取变量
  const results: NodeExecResult[] = []; // 每个已结束节点的成功或失败记录
  let failed = false; // 任意节点失败后设为 true，停止继续执行其他节点
  let error: string | null = null; // 导致整张图失败的原因

  // visit 执行一个指定节点，然后再执行它后面的节点。
  // 它会调用自身来处理前驱节点和后续节点，这种写法叫递归。
  const visit = async (nodeId: string) => {
    // 已经成功执行过的节点不重复执行；图已经失败时也不再执行
    if (outputs.has(nodeId) || failed) return;

    const node = nodesById.get(nodeId);
    if (!node) {
      throw new Error('节点不存在');
    }

    // 当前节点必须等所有前驱节点完成。?? [] 表示取不到前驱列表时使用空数组。
    const preds = incoming.get(nodeId) ?? [];
    for (const predId of preds) {
      await visit(predId); // 前驱节点可能正在等模型返回
    }
    if (failed) return;

    // Object.fromEntries 把 Map 转成普通对象：{ "start-1": {...}, "llm-1": {...} }
    const pool: JsonObject = Object.fromEntries(outputs);
    // 开始节点的输入是用户填写的内容；其他节点的输入是目前的变量池
    const nodeInput: JsonObject = node.type === 'start' ? { ...input } : pool;

    // 节点正式执行前，通知 AppsService 创建这个节点的 RUNNING 记录
    await runtime?.onNodeEvent?.({
      nodeId: node.id,
      nodeType: node.type,
      status: 'RUNNING',
      input: nodeInput,
      output: null,
      error: null,
    });

    let partialOutput: JsonObject | null = null; // LLM 中途已经生成的内容
    let output: JsonObject; // 这个节点执行成功后的输出

    try {
      // 最后一个参数是交给 executeNode 的函数；executeNode 收到模型片段时会调用它。
      output = await executeNode(node, nodeInput, pool, runtime, (partial) => {
        // executeNode 每收到一次模型进度，就把最新的累计内容传给这里
        partialOutput = partial;
      });
    } catch (caught) {
      failed = true;
      error = caught instanceof Error ? caught.message : '运行失败';
      const failedNode: NodeExecResult = {
        nodeId: node.id,
        nodeType: node.type,
        status: 'FAILED',
        input: nodeInput,
        output: partialOutput, // 保留失败前生成的内容，方便用户在运行记录里查看
        error,
      };
      results.push(failedNode);
      await runtime?.onNodeEvent?.(failedNode);
      return;
    }

    // 保存成功结果单独处理：如果这里写库失败，直接交给 AppsService 收尾，
    // 不再进入上面的 catch，避免把已经执行成功的节点误判成模型执行失败
    outputs.set(nodeId, output);
    const succeeded: NodeExecResult = {
      nodeId: node.id,
      nodeType: node.type,
      status: 'SUCCEEDED',
      input: nodeInput,
      output,
      error: null,
    };
    results.push(succeeded);
    await runtime?.onNodeEvent?.(succeeded);

    // 当前节点已成功并保存，接着按连线依次执行后面的节点。
    for (const nextId of outgoing.get(nodeId) ?? []) {
      await visit(nextId);
    }
  };

  await visit(start.id); //访问开始节点

  if (failed) {
    return {
      ok: false,
      output: null,
      error,
      nodes: results,
    };
  }

  // 找到已经执行过的结束节点，把它的输出作为整张图的结果。
  const end = graph.nodes.find((node) => node.type === 'end' && outputs.has(node.id));
  return {
    ok: true,
    output: end ? (outputs.get(end.id) ?? {}) : {},
    error: null,
    nodes: results,
  };
}
