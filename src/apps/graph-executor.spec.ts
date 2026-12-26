import { executeGraph } from './graph-executor.js';
import type { Graph } from './graph.schemas.js';

const viewport = { x: 0, y: 0, zoom: 1 };

function node(
  id: string,
  type: Graph['nodes'][number]['type'],
  data: Graph['nodes'][number]['data'],
): Graph['nodes'][number] {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data,
  };
}

function graphWithTemplate(template: string): Graph {
  return {
    nodes: [
      node('start-1', 'start', { title: '开始' }),
      node('tpl-1', 'template', { title: '欢迎语', template }),
      node('end-1', 'end', { title: '结束' }),
    ],
    edges: [
      { id: 'e1', source: 'start-1', target: 'tpl-1' },
      { id: 'e2', source: 'tpl-1', target: 'end-1' },
    ],
    viewport,
  };
}

describe('executeGraph', () => {
  it('开始 → 模板 → 结束 会按变量生成文本', () => {
    const result = executeGraph(graphWithTemplate('你好，{{name}}。你的问题是：{{ query }}'), {
      name: '阿良',
      query: '天气',
    });

    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ text: '你好，阿良。你的问题是：天气' });
    expect(result.nodes.every((item) => item.status === 'SUCCEEDED')).toBe(true);
    expect(result.nodes.map((item) => item.nodeType)).toEqual(['start', 'template', 'end']);
    expect(result.nodes.find((item) => item.nodeType === 'template')?.input).toEqual({
      name: '阿良',
      query: '天气',
    });
    expect(result.nodes.find((item) => item.nodeType === 'template')?.output).toEqual({
      text: '你好，阿良。你的问题是：天气',
    });
  });

  it('模板没有占位符时原样输出', () => {
    const result = executeGraph(graphWithTemplate('你好，欢迎使用 Flowline'), { text: '忽略我' });
    expect(result.output).toEqual({ text: '你好，欢迎使用 Flowline' });
  });

  it('缺少变量时这次运行失败', () => {
    const result = executeGraph(graphWithTemplate('你好，{{name}}'), { query: '天气' });

    expect(result.ok).toBe(false);
    expect(result.output).toBeNull();
    expect(result.error).toBe('缺少变量：name');
    expect(result.nodes.map((item) => item.nodeType)).toEqual(['start', 'template']);
    expect(result.nodes[0]?.status).toBe('SUCCEEDED');
    expect(result.nodes[1]?.status).toBe('FAILED');
    expect(result.nodes[1]?.input).toEqual({ query: '天气' });
    expect(result.nodes[1]?.output).toBeNull();
    expect(result.nodes[1]?.error).toBe('缺少变量：name');
  });

  it('开始 → 结束 会把输入原样交出', () => {
    const graph: Graph = {
      nodes: [node('start-1', 'start', { title: '开始' }), node('end-1', 'end', { title: '结束' })],
      edges: [{ id: 'e1', source: 'start-1', target: 'end-1' }],
      viewport,
    };

    expect(executeGraph(graph, { text: '直接结束' }).output).toEqual({ text: '直接结束' });
  });
});
