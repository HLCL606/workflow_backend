import type { Graph, GraphNodeType } from './graph.schemas.js';
import { isCatalogModel } from '../credentials/provider-catalog.js';

// 运行时注入的类型
export type JsonObject = Record<string, unknown>;

// 运行时注入的类型
export type LlmRuntime = {
  getApiKey: (provider: string) => Promise<string | null>; // 取出当前空间的明文 Key
  complete: (input: {
    apiKey: string;
    model: string;
    prompt: string;
    thinking?: boolean; // 这个节点要不要打开思考。不传按关闭处理
  }) => Promise<{ text: string; reasoning: string | null }>; // 最终回答和思维链分开返回
};

export type NodeExecResult = {
  nodeId: string;
  nodeType: GraphNodeType;
  status: 'SUCCEEDED' | 'FAILED';
  input: JsonObject;
  output: JsonObject | null;
  error: string | null;
};

export type GraphExecResult = {
  ok: boolean;
  output: JsonObject | null;
  error: string | null;
  nodes: NodeExecResult[];
};

// 只认 {{start-1.name}} 这种写法：节点 id . 字段名
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
// 用来发现旧写法 {{name}}，避免它被原样留在结果里
const ANY_PLACEHOLDER = /\{\{\s*[^}]+\s*\}\}/g;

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

// 渲染模板
function renderTemplate(template: string, pool: JsonObject): string {
  // 替换模板中的变量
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

async function executeNode(
  node: Graph['nodes'][number],
  input: JsonObject,
  pool: JsonObject,
  runtime?: LlmRuntime,
): Promise<JsonObject> {
  if (node.type === 'start') {
    return { ...input };
  }

  if (node.type === 'template') {
    return { text: renderTemplate(node.data.template ?? '', pool) };
  }

  if (node.type === 'llm') {
    if (!runtime) {
      throw new Error('LLM 运行环境未准备好');
    }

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

    const apiKey = await runtime.getApiKey(provider);
    if (!apiKey) {
      throw new Error('请先在设置里配置 DeepSeek Key');
    }

    // prompt 里可以写 {{start-1.query}}，这里替换成变量池里的值
    const rendered = renderTemplate(prompt, pool);
    // 旧图没有 thinking 时按关闭处理，行为和现在一样
    const result = await runtime.complete({
      apiKey,
      model,
      prompt: rendered,
      thinking: node.data.thinking === true,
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
/** 执行图 */
export async function executeGraph(
  graph: Graph, //图
  input: JsonObject = {}, //节点输入
  runtime?: LlmRuntime, //运行时注入的类型
): Promise<GraphExecResult> {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node])); //节点 id 到节点对象的映射
  const incoming = new Map<string, string[]>(); //入边
  const outgoing = new Map<string, string[]>(); //出边

  for (const node of graph.nodes) {
    incoming.set(node.id, []); //入边
    outgoing.set(node.id, []); //出边
  }

  for (const edge of graph.edges) {
    incoming.get(edge.target)!.push(edge.source); //入边
    outgoing.get(edge.source)!.push(edge.target); //出边
  }

  const start = graph.nodes.find((node) => node.type === 'start'); //开始节点
  if (!start) {
    throw new Error('缺少开始节点');
  }

  const outputs = new Map<string, JsonObject>(); //节点输出
  const results: NodeExecResult[] = []; //节点执行结果
  let failed = false; //是否失败
  let error: string | null = null; //错误

  const visit = async (nodeId: string) => {
    if (outputs.has(nodeId) || failed) return;

    const node = nodesById.get(nodeId);
    if (!node) {
      throw new Error('节点不存在');
    }

    const preds = incoming.get(nodeId) ?? [];
    for (const predId of preds) {
      await visit(predId); // 前驱节点可能正在等模型返回
    }
    if (failed) return;

    const pool: JsonObject = Object.fromEntries(outputs); //变量池：已经跑完的节点，按节点 id 放下它们的输出
    const nodeInput: JsonObject = node.type === 'start' ? { ...input } : pool; //节点输入

    try {
      const output = await executeNode(node, nodeInput, pool, runtime);
      outputs.set(nodeId, output);
      results.push({
        nodeId: node.id,
        nodeType: node.type,
        status: 'SUCCEEDED',
        input: nodeInput,
        output,
        error: null,
      });
    } catch (caught) {
      failed = true;
      error = caught instanceof Error ? caught.message : '运行失败';
      results.push({
        nodeId: node.id,
        nodeType: node.type,
        status: 'FAILED',
        input: nodeInput,
        output: null,
        error,
      });
      return;
    }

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

  const end = graph.nodes.find((node) => node.type === 'end' && outputs.has(node.id));
  return {
    ok: true,
    output: end ? (outputs.get(end.id) ?? {}) : {},
    error: null,
    nodes: results,
  };
}
