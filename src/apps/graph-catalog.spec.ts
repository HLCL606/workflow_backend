import { checkGraphCatalog } from './graph-catalog.js';
import type { Graph } from './graph.schemas.js';

const viewport = { x: 0, y: 0, zoom: 1 };

function graphWithLlm(data: {
  title: string;
  provider?: string;
  model?: string;
  prompt?: string;
}): Graph {
  return {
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
        data,
      },
    ],
    edges: [],
    viewport,
  };
}

describe('checkGraphCatalog', () => {
  it('LLM 还没选供应商和模型时可以通过', () => {
    expect(checkGraphCatalog(graphWithLlm({ title: 'LLM' }))).toEqual({ ok: true });
  });

  it('目录里的供应商和模型可以通过', () => {
    expect(
      checkGraphCatalog(
        graphWithLlm({
          title: 'LLM',
          provider: 'deepseek',
          model: 'deepseek-flash',
        }),
      ),
    ).toEqual({ ok: true });
  });

  it('不支持的供应商不能保存', () => {
    expect(checkGraphCatalog(graphWithLlm({ title: 'LLM', provider: 'openai' }))).toEqual({
      ok: false,
      message: 'LLM 节点使用了不支持的供应商',
    });
  });

  it('只填模型、不填供应商时不能保存', () => {
    expect(checkGraphCatalog(graphWithLlm({ title: 'LLM', model: 'deepseek-flash' }))).toEqual({
      ok: false,
      message: 'LLM 节点选择模型前要先选择供应商',
    });
  });

  it('目录外的模型不能保存', () => {
    expect(
      checkGraphCatalog(
        graphWithLlm({
          title: 'LLM',
          provider: 'deepseek',
          model: 'deepseek-chat',
        }),
      ),
    ).toEqual({
      ok: false,
      message: 'LLM 节点使用了不支持的模型',
    });
  });
});
