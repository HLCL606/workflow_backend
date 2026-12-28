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
