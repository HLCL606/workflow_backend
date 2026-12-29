import { callDeepSeekChat } from './deepseek.client.js';

function sseBody(chunks: string[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function streamResponse(chunks: string[]) {
  return {
    ok: true,
    status: 200,
    body: sseBody(chunks),
    json: async () => {
      throw new Error('流式成功时不应再按整份 JSON 读取');
    },
  };
}

describe('callDeepSeekChat', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('成功时拼回流式文本，并且不把 Key 放进 URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        streamResponse([
          'data: {"choices":[{"delta":{"content":"你好，"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"阿良"}}]}\n\n',
          'data: {"choices":[{"delta":{"reasoning_content":"不该带出去的思维链"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '打个招呼',
      }),
    ).resolves.toEqual({ text: '你好，阿良', reasoning: null });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(url).not.toContain('sk-test-deepseek-key');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer sk-test-deepseek-key',
    });
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'deepseek-flash',
      stream: true,
      thinking: { type: 'disabled' },
    });
  });

  it('打开思考时分别拼回思维链和最终回答', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"先比较"}}]}\n\n',
            'data: {"choices":[{"delta":{"reasoning_content":"整数部分"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"9.8 "}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"更大"}}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
    );

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '9.11 和 9.8 哪个大',
        thinking: true,
      }),
    ).resolves.toEqual({ text: '9.8 更大', reasoning: '先比较整数部分' });
  });

  it('每拼上一片就通知当前累计结果，最终返回值不变', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"先想"}}]}\n\n',
            'data: {"choices":[{"delta":{}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
    );

    const seen: Array<{ text: string; reasoning: string | null }> = [];
    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '打个招呼',
        thinking: true,
        onProgress: (progress) => {
          seen.push(progress);
        },
      }),
    ).resolves.toEqual({ text: '你好', reasoning: '先想' });

    expect(seen).toEqual([
      { text: '', reasoning: '先想', deltaText: '', deltaReasoning: '先想' },
      { text: '你好', reasoning: '先想', deltaText: '你好', deltaReasoning: '' },
    ]);
  });

  it('进度回调返回 Promise 时，会等它写完再继续收下一片', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
    );

    const order: string[] = [];
    await callDeepSeekChat({
      apiKey: 'sk-test-deepseek-key',
      model: 'deepseek-flash',
      prompt: '打个招呼',
      onProgress: async (progress) => {
        order.push(`start:${progress.text}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`end:${progress.text}`);
      },
    });

    expect(order).toEqual(['start:你', 'end:你', 'start:你好', 'end:你好']);
  });

  it('一行被拆到两次读取时，仍能拼回完整结果', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"content":"你',
            '好"}}]}\n\ndata: [DONE]\n\n',
          ]),
        ),
    );

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '打个招呼',
      }),
    ).resolves.toEqual({ text: '你好', reasoning: null });
  });

  it('打开思考但没有思维链时，最终回答仍然成功', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"content":"最终回答"}}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
    );

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '打个招呼',
        thinking: true,
      }),
    ).resolves.toEqual({ text: '最终回答', reasoning: null });
  });

  it('接口失败时抛出对方的错误信息', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Authentication Fails' } }), {
          status: 401,
        }),
      ),
    );

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '打个招呼',
      }),
    ).rejects.toThrow('Authentication Fails');
  });

  it('没有返回文本时失败', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          streamResponse([
            'data: {"choices":[{"delta":{"content":"   "}}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
    );

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '打个招呼',
      }),
    ).rejects.toThrow('DeepSeek 没有返回文本');
  });
});

describe('callDeepSeekChat 异常与清理', () => {
  const input = { apiKey: 'sk-test-deepseek-key', model: 'deepseek-flash', prompt: '你好' };
  const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
  const content = (text: string) => event({ choices: [{ delta: { content: text } }] });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function openStream(chunks: string[], close = true) {
    const cancelled = vi.fn();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        if (close) controller.close();
      },
      cancel: cancelled,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
    return cancelled;
  }

  it('没有结束标记就断开时失败，并保留已通知的部分内容', async () => {
    openStream([content('部分内容')]);
    const onProgress = vi.fn();
    await expect(callDeepSeekChat({ ...input, onProgress })).rejects.toThrow('连接提前结束');
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ text: '部分内容' }));
  });

  it.each([
    ['length', '长度上限'],
    ['content_filter', '内容审核'],
    ['insufficient_system_resource', '资源不足'],
    ['aborted', '异常停止'],
  ])('停止原因为 %s 时失败', async (reason, message) => {
    const cancelled = openStream(
      [
        content('部分内容'),
        event({ choices: [{ delta: {}, finish_reason: reason }] }),
        'data: [DONE]\n\n',
      ],
      false,
    );
    await expect(callDeepSeekChat(input)).rejects.toThrow(message);
    expect(cancelled).toHaveBeenCalled();
  });

  it('收到结束标记后关闭仍然打开的流', async () => {
    const cancelled = openStream(
      [
        ': keep-alive\n\n',
        content('完整回答'),
        event({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        'data: [DONE]\n\n',
      ],
      false,
    );
    await expect(callDeepSeekChat(input)).resolves.toEqual({ text: '完整回答', reasoning: null });
    expect(cancelled).toHaveBeenCalled();
  });

  it('最后一行没有换行时也能识别结束标记', async () => {
    openStream([content('完整回答'), 'data: [DONE]']);
    await expect(callDeepSeekChat(input)).resolves.toEqual({ text: '完整回答', reasoning: null });
  });

  it('进度回调失败时关闭流', async () => {
    const cancelled = openStream([content('部分内容')], false);
    await expect(
      callDeepSeekChat({
        ...input,
        onProgress: () => {
          throw new Error('保存失败');
        },
      }),
    ).rejects.toThrow('保存失败');
    expect(cancelled).toHaveBeenCalled();
  });

  it('网关返回非 JSON 错误时保留 HTTP 状态码', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 })),
    );
    await expect(callDeepSeekChat(input)).rejects.toThrow('DeepSeek 调用失败（502）');
  });

  it('长时间没有数据时空闲超时，并清除计时器', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      }),
    );

    const result = callDeepSeekChat(input);
    const assertion = expect(result).rejects.toThrow('长时间没有返回数据');
    await vi.advanceTimersByTimeAsync(120_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('持续收到保活数据时仍受总时长限制', async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            const timer = setInterval(() => {
              controller.enqueue(encoder.encode(': keep-alive\n\n'));
            }, 60_000);
            init.signal?.addEventListener('abort', () => {
              clearInterval(timer);
              controller.error(new Error('aborted'));
            });
          },
        });
        return new Response(body);
      }),
    );

    const result = callDeepSeekChat(input);
    const assertion = expect(result).rejects.toThrow('DeepSeek 调用超时');
    await vi.advanceTimersByTimeAsync(600_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});
