const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_TIMEOUT_MS = 60_000; // 单次调用最多等 60 秒

export type DeepSeekChatInput = {
  apiKey: string; // 明文 Key，只在服务器内部传递
  model: string; // 目录里的模型 id，例如 deepseek-flash
  prompt: string; // 已经替换好 {{start-1.query}} 的最终提示词
};

/** 调用 DeepSeek 对话接口，返回模型的最终文本 */
export async function callDeepSeekChat(input: DeepSeekChatInput): Promise<string> {
  const controller = new AbortController();
  //给这次 fetch 一个可以取消的开关。60 秒到了就 abort()，请求会被中断
  const timer = setTimeout(() => controller.abort(), DEEPSEEK_TIMEOUT_MS);
  //timer 是一个可以手动取消的定时器。60 秒后调用 abort()，请求会被中断

  try {
    // 发起请求
    const response = await fetch(DEEPSEEK_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`, // Key 只放在请求头，不进 URL
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: input.prompt }],
        stream: false,
        thinking: { type: 'disabled' }, // 这一期关掉思考，只取最终回答
      }),
      signal: controller.signal, // 超时后中断这次请求
    });

    // 解析响应
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      throw new Error(payload.error?.message || `DeepSeek 调用失败（${response.status}）`);
    }

    const text = payload.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new Error('DeepSeek 没有返回文本');
    }

    return text;
  } catch (caught) {
    if (caught instanceof Error && caught.name === 'AbortError') {
      throw new Error('DeepSeek 调用超时');
    }
    throw caught;
  } finally {
    clearTimeout(timer); // 无论成功失败，都清掉定时器
  }
}
