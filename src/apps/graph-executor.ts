import type { Graph, GraphNodeType } from './graph.schemas.js';

export type JsonObject = Record<string, unknown>;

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

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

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

function renderTemplate(template: string, input: JsonObject): string {
  return template.replace(PLACEHOLDER, (_match, name: string) => stringifyVar(name, input[name]));
}

function executeNode(
  type: GraphNodeType,
  data: Graph['nodes'][number]['data'],
  input: JsonObject,
): JsonObject {
  if (type === 'start') {
    return { ...input };
  }

  if (type === 'template') {
    return { text: renderTemplate(data.template ?? '', input) };
  }

  return { ...input };
}

/** 执行图 */
export function executeGraph(graph: Graph, input: JsonObject = {}): GraphExecResult {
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

  const visit = (nodeId: string) => {
    if (outputs.has(nodeId) || failed) return; //如果节点输出已存在或失败，则返回

    const node = nodesById.get(nodeId); //节点对象
    if (!node) {
      throw new Error('节点不存在');
    }

    const preds = incoming.get(nodeId) ?? []; //入边
    for (const predId of preds) {
      visit(predId); //访问前驱节点
    }
    if (failed) return; //如果失败，则返回

    const nodeInput: JsonObject =
      node.type === 'start'
        ? { ...input }
        : preds.length > 0
          ? { ...(outputs.get(preds[0]) ?? {}) }
          : {}; //节点输入

    try {
      const output = executeNode(node.type, node.data, nodeInput); // 执行节点
      outputs.set(nodeId, output); //设置节点输出
      results.push({
        //添加节点执行结果
        nodeId: node.id,
        nodeType: node.type,
        status: 'SUCCEEDED',
        input: nodeInput,
        output,
        error: null,
      });
    } catch (caught) {
      failed = true; //设置失败
      error = caught instanceof Error ? caught.message : '运行失败'; //设置错误
      results.push({
        nodeId: node.id, //节点 id
        nodeType: node.type, //节点类型
        status: 'FAILED',
        input: nodeInput, //节点输入
        output: null, //节点输出 null 表示失败
        error, //节点错误
      });
      return;
    }

    for (const nextId of outgoing.get(nodeId) ?? []) {
      visit(nextId);
    }
  };

  visit(start.id); //访问开始节点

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
