import { checkRunnableGraph } from './graph-validator.js';
import type { Graph } from './graph.schemas.js';

const viewport = { x: 0, y: 0, zoom: 1 };

function node(id: string, type: Graph['nodes'][number]['type'], x = 0): Graph['nodes'][number] {
  return {
    id,
    type,
    position: { x, y: 0 },
    data: { title: id },
  };
}

describe('checkRunnableGraph', () => {
  it('开始 → 模板 → 结束 可以通过', () => {
    const graph: Graph = {
      nodes: [node('start-1', 'start'), node('tpl-1', 'template', 200), node('end-1', 'end', 400)],
      edges: [
        { id: 'e1', source: 'start-1', target: 'tpl-1' },
        { id: 'e2', source: 'tpl-1', target: 'end-1' },
      ],
      viewport,
    };

    expect(checkRunnableGraph(graph)).toEqual({ ok: true });
  });

  it('只有开始节点时不能运行', () => {
    const graph: Graph = {
      nodes: [node('start-1', 'start')],
      edges: [],
      viewport,
    };

    expect(checkRunnableGraph(graph)).toEqual({
      ok: false,
      message: '缺少结束节点',
    });
  });

  it('结束节点没连上时算断线', () => {
    const graph: Graph = {
      nodes: [node('start-1', 'start'), node('end-1', 'end', 200)],
      edges: [],
      viewport,
    };

    expect(checkRunnableGraph(graph)).toEqual({
      ok: false,
      message: '存在未连接到开始节点的断线节点',
    });
  });

  it('有环时不能运行', () => {
    const graph: Graph = {
      nodes: [node('start-1', 'start'), node('tpl-1', 'template', 200), node('end-1', 'end', 400)],
      edges: [
        { id: 'e1', source: 'start-1', target: 'tpl-1' },
        { id: 'e2', source: 'tpl-1', target: 'end-1' },
        { id: 'e3', source: 'end-1', target: 'tpl-1' },
      ],
      viewport,
    };

    expect(checkRunnableGraph(graph)).toEqual({
      ok: false,
      message: '图中存在环',
    });
  });
});
