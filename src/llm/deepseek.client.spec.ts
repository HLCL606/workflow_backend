import { callDeepSeekChat } from './deepseek.client.js';

describe('callDeepSeekChat', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('成功时返回模型文本，并且不把 Key 放进 URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: '  你好，阿良  ',
              reasoning_content: '  不该带出去的思维链  ',
            },
          },
        ],
      }),
    });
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
      stream: false,
      thinking: { type: 'disabled' },
    });
  });

  it('打开思考时分别返回思维链和最终回答', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: '  9.8 更大  ',
              reasoning_content: '  先比较整数部分  ',
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      callDeepSeekChat({
        apiKey: 'sk-test-deepseek-key',
        model: 'deepseek-flash',
        prompt: '9.11 和 9.8 哪个大',
        thinking: true,
      }),
    ).resolves.toEqual({ text: '9.8 更大', reasoning: '先比较整数部分' });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      stream: false,
      thinking: { type: 'enabled' },
    });
  });

  it('打开思考但没有思维链时，最终回答仍然成功', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '最终回答', reasoning_content: '   ' } }],
        }),
      }),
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
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: { message: 'Authentication Fails' } }),
      }),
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
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '   ' } }] }),
      }),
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
