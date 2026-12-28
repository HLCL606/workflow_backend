const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_TIMEOUT_MS = 60_000; // 单次调用最多等 60 秒

export type DeepSeekChatInput = {
  apiKey: string; // 明文 Key，只在服务器内部传递
  model: string; // 目录里的模型 id，例如 deepseek-flash
  prompt: string; // 已经替换好 {{start-1.query}} 的最终提示词
  thinking?: boolean; // 这个节点要不要打开思考。不传按关闭处理
};

// 一次调用拿回两段内容：最终回答给后面节点用，思维链以后只拿去展示
export type DeepSeekChatResult = {
  text: string; // 最终回答，对应 DeepSeek 的 content
  reasoning: string | null; // 思维链。没打开思考时是 null
};

/** 调用 DeepSeek 对话接口，返回最终回答，以及打开思考后的思维链 */
export async function callDeepSeekChat(input: DeepSeekChatInput): Promise<DeepSeekChatResult> {
  const controller = new AbortController();
  // 给这次 fetch 一个可以取消的开关。60 秒到了就 abort()，请求会被中断
  const timer = setTimeout(() => controller.abort(), DEEPSEEK_TIMEOUT_MS);

  // 只有明确写成 true 才打开思考。不传或 false 都关掉，旧调用保持原来的行为
  const thinkingEnabled = input.thinking === true;

  try {
    const response = await fetch(DEEPSEEK_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`, // Key 只放在请求头，不进 URL
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: input.prompt }],
        stream: false, // 这一期等整次生成结束，再一次拿到结果
        // DeepSeek 不写 thinking 时默认打开思考。关闭时也要明确写成 disabled
        thinking: { type: thinkingEnabled ? 'enabled' : 'disabled' },
      }),
      signal: controller.signal, // 超时后中断这次请求
    });

    const payload = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          reasoning_content?: string | null; // 打开思考后，思维链在这个字段
        };
      }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      throw new Error(payload.error?.message || `DeepSeek 调用失败（${response.status}）`);
    }

    const text = payload.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new Error('DeepSeek 没有返回文本');
    }

    // 思考关闭时，即使对方带回了思维链，也不往外传
    const rawReasoning = payload.choices?.[0]?.message?.reasoning_content?.trim();
    const reasoning = thinkingEnabled && rawReasoning ? rawReasoning : null;

    return { text, reasoning };
  } catch (caught) {
    if (caught instanceof Error && caught.name === 'AbortError') {
      throw new Error('DeepSeek 调用超时');
    }
    throw caught;
  } finally {
    clearTimeout(timer); // 无论成功失败，都清掉定时器
  }
}
