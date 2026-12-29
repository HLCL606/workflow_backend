import { graphSchema } from './graph.schemas.js';

const viewport = { x: 0, y: 0, zoom: 1 };

describe('graphSchema', () => {
  it('LLM 还没选模型和 prompt 时，草稿也可以保存', () => {
    const graph = graphSchema.parse({
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          position: { x: 0, y: 0 },
          data: { title: '开始' },
        },
        {
          id: 'llm-1',
          type: 'llm',
          position: { x: 200, y: 0 },
          data: { title: 'LLM' },
        },
      ],
      edges: [],
      viewport,
    });

    expect(graph.nodes[1]?.type).toBe('llm');
    expect(graph.nodes[1]?.type === 'llm' ? graph.nodes[1].data.thinking : undefined).toBeUndefined();
  });

  it('LLM 节点可以保存思考开关', () => {
    const graph = graphSchema.parse({
      nodes: [
        {
          id: 'llm-1',
          type: 'llm',
          position: { x: 0, y: 0 },
          data: { title: 'LLM', thinking: true },
        },
      ],
      edges: [],
      viewport,
    });

    expect(graph.nodes[0]?.type === 'llm' ? graph.nodes[0].data.thinking : undefined).toBe(true);
  });

  it('thinking 写成字符串时不能保存', () => {
    const result = graphSchema.safeParse({
      nodes: [
        {
          id: 'llm-1',
          type: 'llm',
          position: { x: 0, y: 0 },
          data: { title: 'LLM', thinking: 'true' },
        },
      ],
      edges: [],
      viewport,
    });

    expect(result.success).toBe(false);
  });

  it('不认识的节点类型不能保存', () => {
    const result = graphSchema.safeParse({
      nodes: [
        {
          id: 'http-1',
          type: 'http',
          position: { x: 0, y: 0 },
          data: { title: 'HTTP' },
        },
      ],
      edges: [],
      viewport,
    });

    expect(result.success).toBe(false);
  });
});
