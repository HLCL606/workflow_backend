import { executeGraph, type LlmRuntime } from './graph-executor.js';
import type { Graph } from './graph.schemas.js';
import { vi } from 'vitest';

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

function graphWithLlm(data: Graph['nodes'][number]['data']): Graph {
  return {
    nodes: [
      node('start-1', 'start', { title: '开始' }),
      node('llm-1', 'llm', data),
      node('end-1', 'end', { title: '结束' }),
    ],
    edges: [
      { id: 'e1', source: 'start-1', target: 'llm-1' },
      { id: 'e2', source: 'llm-1', target: 'end-1' },
    ],
    viewport,
  };
}

function fakeRuntime(overrides: Partial<LlmRuntime> = {}): LlmRuntime {
  return {
    getApiKey: vi.fn(async () => 'sk-test-deepseek-key'),
    complete: vi.fn(async ({ prompt, thinking }) => ({
      text: `模型回复：${prompt}`,
      reasoning: thinking ? `思考：${prompt}` : null,
    })),
    ...overrides,
  };
}

describe('executeGraph', () => {
  it('开始 → 模板 → 结束 会按变量生成文本', async () => {
    const result = await executeGraph(
      graphWithTemplate('你好，{{start-1.name}}。你的问题是：{{ start-1.query }}'),
      {
        name: '阿良',
        query: '天气',
      },
    );

    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ text: '你好，阿良。你的问题是：天气' });
    expect(result.nodes.every((item) => item.status === 'SUCCEEDED')).toBe(true);
    expect(result.nodes.map((item) => item.nodeType)).toEqual(['start', 'template', 'end']);
    expect(result.nodes.find((item) => item.nodeType === 'template')?.input).toEqual({
      'start-1': { name: '阿良', query: '天气' },
    });
    expect(result.nodes.find((item) => item.nodeType === 'template')?.output).toEqual({
      text: '你好，阿良。你的问题是：天气',
    });
  });

  it('模板没有占位符时原样输出', async () => {
    const result = await executeGraph(graphWithTemplate('你好，欢迎使用 Flowline'), {
      text: '忽略我',
    });
    expect(result.output).toEqual({ text: '你好，欢迎使用 Flowline' });
  });

  it('缺少变量时这次运行失败', async () => {
    const result = await executeGraph(graphWithTemplate('你好，{{start-1.name}}'), {
      query: '天气',
    });

    expect(result.ok).toBe(false);
    expect(result.output).toBeNull();
    expect(result.error).toBe('缺少变量：start-1.name');
    expect(result.nodes.map((item) => item.nodeType)).toEqual(['start', 'template']);
    expect(result.nodes[0]?.status).toBe('SUCCEEDED');
    expect(result.nodes[1]?.status).toBe('FAILED');
    expect(result.nodes[1]?.input).toEqual({ 'start-1': { query: '天气' } });
    expect(result.nodes[1]?.output).toBeNull();
    expect(result.nodes[1]?.error).toBe('缺少变量：start-1.name');
  });

  it('开始 → 结束 会把输入原样交出', async () => {
    const graph: Graph = {
      nodes: [node('start-1', 'start', { title: '开始' }), node('end-1', 'end', { title: '结束' })],
      edges: [{ id: 'e1', source: 'start-1', target: 'end-1' }],
      viewport,
    };

    expect((await executeGraph(graph, { text: '直接结束' })).output).toEqual({ text: '直接结束' });
  });

  it('旧的 {{name}} 写法不能再运行', async () => {
    const result = await executeGraph(graphWithTemplate('你好，{{name}}'), { name: '阿良' });

    expect(result.ok).toBe(false);
    expect(result.error).toBe('变量必须写成 {{节点id.字段}}，例如 {{start-1.name}}');
  });

  it('后面的模板仍能引用开始节点的变量', async () => {
    const graph: Graph = {
      nodes: [
        node('start-1', 'start', { title: '开始' }),
        node('tpl-1', 'template', { title: '第一段', template: '你好，{{start-1.name}}' }),
        node('tpl-2', 'template', {
          title: '第二段',
          template: '{{tpl-1.text}} / {{start-1.name}}',
        }),
        node('end-1', 'end', { title: '结束' }),
      ],
      edges: [
        { id: 'e1', source: 'start-1', target: 'tpl-1' },
        { id: 'e2', source: 'tpl-1', target: 'tpl-2' },
        { id: 'e3', source: 'tpl-2', target: 'end-1' },
      ],
      viewport,
    };

    const result = await executeGraph(graph, { name: '阿良' });
    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ text: '你好，阿良 / 阿良' });
  });

  it('LLM 节点会替换 prompt 变量，并把模型文本交给结束节点', async () => {
    const runtime = fakeRuntime();
    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
        prompt: '请介绍 {{start-1.name}}',
      }),
      { name: '阿良' },
      runtime,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ text: '模型回复：请介绍 阿良' });
    expect(runtime.getApiKey).toHaveBeenCalledWith('deepseek');
    expect(runtime.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '请介绍 阿良',
        thinking: false,
        onProgress: expect.any(Function),
      }),
    );
    expect(result.nodes.find((item) => item.nodeType === 'llm')?.output).toEqual({
      text: '模型回复：请介绍 阿良',
      reasoning: null,
    });
  });

  it('打开思考时 LLM 节点留下思维链，结束输出只给最终回答', async () => {
    const runtime = fakeRuntime();
    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
        prompt: '请介绍 {{start-1.name}}',
        thinking: true,
      }),
      { name: '阿良' },
      runtime,
    );

    expect(result.ok).toBe(true);
    expect(runtime.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '请介绍 阿良',
        thinking: true,
        onProgress: expect.any(Function),
      }),
    );
    expect(result.nodes.find((item) => item.nodeType === 'llm')?.output).toEqual({
      text: '模型回复：请介绍 阿良',
      reasoning: '思考：请介绍 阿良',
    });
    expect(result.output).toEqual({ text: '模型回复：请介绍 阿良' });
    expect(result.nodes.find((item) => item.nodeType === 'end')?.output).toEqual({
      text: '模型回复：请介绍 阿良',
    });
  });

  it('LLM 没填提示词时节点失败', async () => {
    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
      }),
      {},
      fakeRuntime(),
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBe('LLM 节点还没填写提示词');
    expect(result.nodes.map((item) => item.nodeType)).toEqual(['start', 'llm']);
    expect(result.nodes[1]?.status).toBe('FAILED');
  });

  it('没配 Key 时 LLM 节点失败', async () => {
    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
        prompt: '你好',
      }),
      {},
      fakeRuntime({ getApiKey: vi.fn(async () => null) }),
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBe('请先在设置里配置 DeepSeek Key');
  });

  it('LLM 生成过程中先交出进行中的输出，结束时再交出最终结果', async () => {
    const events: Array<{ nodeId: string; status: string; output: unknown }> = [];
    const runtime = fakeRuntime({
      complete: vi.fn(async ({ prompt, onProgress }) => {
        await onProgress?.({ text: '模型', reasoning: null });
        await onProgress?.({ text: `模型回复：${prompt}`, reasoning: null });
        return { text: `模型回复：${prompt}`, reasoning: null };
      }),
      onNodeEvent: (event) => {
        events.push({ nodeId: event.nodeId, status: event.status, output: event.output });
      },
    });

    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
        prompt: '请介绍 {{start-1.name}}',
      }),
      { name: '阿良' },
      runtime,
    );

    expect(result.ok).toBe(true);
    expect(events.filter((item) => item.nodeId === 'llm-1')).toEqual([
      { nodeId: 'llm-1', status: 'RUNNING', output: null },
      { nodeId: 'llm-1', status: 'RUNNING', output: { text: '模型', reasoning: null } },
      {
        nodeId: 'llm-1',
        status: 'RUNNING',
        output: { text: '模型回复：请介绍 阿良', reasoning: null },
      },
      {
        nodeId: 'llm-1',
        status: 'SUCCEEDED',
        output: { text: '模型回复：请介绍 阿良', reasoning: null },
      },
    ]);
  });

  it('没有注入运行环境时，带 LLM 的图不能跑', async () => {
    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
        prompt: '你好',
      }),
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBe('LLM 运行环境未准备好');
  });
});

describe('executeGraph 失败时的进度', () => {
  it('LLM 失败后返回已经生成的部分内容', async () => {
    const runtime = fakeRuntime({
      complete: vi.fn(async ({ onProgress }) => {
        await onProgress?.({
          text: '部分',
          reasoning: '思考',
          deltaText: '部分',
          deltaReasoning: '思考',
        });
        throw new Error('连接中断');
      }),
      onNodeEvent: vi.fn(),
    });
    const result = await executeGraph(
      graphWithLlm({
        title: 'LLM',
        provider: 'deepseek',
        model: 'deepseek-flash',
        prompt: '你好',
        thinking: true,
      }),
      {},
      runtime,
    );
    expect(result.ok).toBe(false);
    expect(result.nodes.at(-1)).toMatchObject({
      status: 'FAILED',
      output: { text: '部分', reasoning: '思考' },
      error: '连接中断',
    });
    expect(runtime.onNodeEvent).toHaveBeenCalledWith(
      expect.objectContaining({ delta: { text: '部分', reasoning: '思考' } }),
    );
  });
});
