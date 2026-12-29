import type { Graph } from './graph.schemas.js';

export type GraphCheckResult = { ok: true } | { ok: false; message: string };

export function checkRunnableGraph(graph: Graph): GraphCheckResult {
  const startNodes = graph.nodes.filter((node) => node.type === 'start');
  if (startNodes.length === 0) {
    return { ok: false, message: '缺少开始节点' };
  }
  if (startNodes.length > 1) {
    return { ok: false, message: '只能有一个开始节点' };
  }

  const endNodes = graph.nodes.filter((node) => node.type === 'end');
  if (endNodes.length === 0) {
    return { ok: false, message: '缺少结束节点' };
  }

  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  if (nodeIds.size !== graph.nodes.length) {
    return { ok: false, message: '节点 id 不能重复' };
  }

  const outgoing = new Map<string, string[]>();
  for (const node of graph.nodes) {
    outgoing.set(node.id, []);
  }

  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      return { ok: false, message: '连线指向了不存在的节点' };
    }
    outgoing.get(edge.source)!.push(edge.target);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  const hasCycleFrom = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;

    visiting.add(id);
    for (const nextId of outgoing.get(id) ?? []) {
      if (hasCycleFrom(nextId)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const node of graph.nodes) {
    if (hasCycleFrom(node.id)) {
      return { ok: false, message: '图中存在环' };
    }
  }

  const reachable = new Set<string>();
  const stack = [startNodes[0].id];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const nextId of outgoing.get(id) ?? []) {
      stack.push(nextId);
    }
  }

  if (reachable.size !== graph.nodes.length) {
    return { ok: false, message: '存在未连接到开始节点的断线节点' };
  }

  if (!endNodes.some((node) => reachable.has(node.id))) {
    return { ok: false, message: '从开始节点走不到结束节点' };
  }

  return { ok: true };
}
