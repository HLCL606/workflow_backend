/**
 * DeepSeek 流式调用。执行器执行 LLM 节点时，通过 AppsService 提供的 complete 调用这里。
 *
 * 数据分两个方向：
 * 1. 后端 → DeepSeek：发送模型名、提示词和思考开关。
 * 2. DeepSeek → 后端：不断返回小片段。每收到一片，调用 input.onProgress，
 *    通知 graph-executor.ts；全部结束后，return 完整结果给执行器。
 *
 * 这里连接的是「后端到 DeepSeek」。浏览器目前通过查询运行详情获取进度，
 * 浏览器到后端的长连接还需要后续实现。
 */
const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_TIMEOUT_MS = 600_000; // 一次模型调用从发出请求到结束，最多允许 600 秒
const DEEPSEEK_IDLE_TIMEOUT_MS = 120_000; // 连续 120 秒没有收到 DeepSeek 的任何数据，就认为连接卡住了

// 收流过程中交给执行器的进度。累计内容用于保存快照，新增内容留给后面的长连接推送
export type DeepSeekChatProgress = {
  text: string; // 到目前为止拼好的最终回答。思考阶段可能还是空字符串
  reasoning: string | null; // 到目前为止的思维链。没打开思考时是 null
  deltaText: string; // 这一次新增的最终回答，不包含之前收到的内容
  deltaReasoning: string; // 这一次新增的思维链。没有新增时是空字符串
};

// 调用 DeepSeek 所需的参数，由 graph-executor.ts 的 executeNode 组装。
export type DeepSeekChatInput = {
  apiKey: string; // 明文 Key，只在服务器内部传递
  model: string; // 目录里的模型 id，例如 deepseek-flash
  prompt: string; // 已经替换好 {{start-1.query}} 的最终提示词
  thinking?: boolean; // 这个节点要不要打开思考。不传按关闭处理
  onProgress?: (progress: DeepSeekChatProgress) => void | Promise<void>; // 每收到新内容就调用。不传则只在结束时返回
};

// 一次调用拿回两段内容：最终回答给后面节点用，思维链只拿去展示
export type DeepSeekChatResult = {
  text: string; // 最终回答，对应 DeepSeek 的 content
  reasoning: string | null; // 思维链。没打开思考时是 null
};

// DeepSeek 返回的一条流式数据转换成 JSON 对象后的结构，例如：
// data: {"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}
// 这些类型只帮助 TypeScript 检查代码，不会在运行时自动校验 DeepSeek 返回的数据。
type DeepSeekStreamChunk = {
  choices?: Array<{
    delta?: {
      content?: string | null; // 这一片新增的最终回答
      reasoning_content?: string | null; // 这一片新增的思维链
    };
    finish_reason?: string | null; // 模型停止生成的原因。还在生成时通常是 null
  }>;
  error?: { message?: string };
};

/**
 * 从 DeepSeek 的 SSE 文本里，抽出每一段 data 内容。
 * buffer：之前剩下的半行 + 这次新收到的文本。
 * 网络可能把一条数据拆成两次传输，所以最后不完整的一行要留到下一次。
 * 返回 { lines, rest }：lines 是完整的数据内容，rest 是剩余的半行。
 */
function takeSseDataLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split('\n'); // 按换行把已收到的文本切成多行
  // 最后一段可能还没收完整，留到下一次再拼
  const rest = parts.pop() ?? '';
  const lines: string[] = [];

  for (const part of parts) {
    const line = part.trim(); // 去掉这一行两端的空白，兼容 \r\n 换行
    if (!line.startsWith('data:')) continue; // 空行和 : keep-alive 这类保活注释都跳过
    lines.push(line.slice('data:'.length).trim()); // 去掉开头的 data:，只留下后面的 JSON 或 [DONE]
  }

  return { lines, rest };
}

/** 模型没有正常写完时，阻止后面的节点把半截内容当成完整结果 */
function assertNormalFinish(reason: string): void {
  if (reason === 'stop') return; // stop 表示模型自己正常结束了回答
  if (reason === 'length') {
    throw new Error('DeepSeek 输出达到长度上限，回答不完整');
  }
  if (reason === 'content_filter') {
    throw new Error('DeepSeek 的回答被内容审核中断');
  }
  if (reason === 'insufficient_system_resource') {
    throw new Error('DeepSeek 服务器资源不足，回答被中断');
  }
  throw new Error(`DeepSeek 异常停止生成（${reason}）`);
}

/**
 * 工作流执行到 LLM 节点时调用 DeepSeek。
 * DeepSeek 一边生成，这里一边通过 input.onProgress 通知执行器；
 * 确认整段回答正常结束后，返回完整的最终回答和思维链。
 * input：executeNode 组装的参数对象。
 * 返回 Promise<DeepSeekChatResult>：executeNode 用 await 等待，最终拿到完整回答和思维链。
 */
export async function callDeepSeekChat(input: DeepSeekChatInput): Promise<DeepSeekChatResult> {
  const controller = new AbortController(); // 用来主动中断这次请求
  let timeoutMessage: string | null = null; // 记下是哪一种超时，方便返回对应的错误
  let idleTimer: ReturnType<typeof setTimeout> | undefined; // 空闲计时器，每次收到数据都会重新开始

  // message 是超时时要告诉用户的原因
  const abortForTimeout = (message: string) => {
    if (timeoutMessage !== null) return; // 已经超时过，保留第一次的原因
    timeoutMessage = message;
    controller.abort(); // 中断 fetch，以及正在等待的流读取
  };

  const clearIdleTimer = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
  };

  // 重新计算「多久没收到数据」
  const resetIdleTimer = () => {
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      abortForTimeout('DeepSeek 长时间没有返回数据，调用已中断');
    }, DEEPSEEK_IDLE_TIMEOUT_MS);
  };

  // 总时长计时器只设置一次，收到数据也不会延长
  const totalTimer = setTimeout(() => {
    abortForTimeout('DeepSeek 调用超时');
  }, DEEPSEEK_TIMEOUT_MS);
  resetIdleTimer();

  // 只有明确写成 true 才打开思考。不传或 false 都关掉，旧调用保持原来的行为
  const thinkingEnabled = input.thinking === true;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined; // 读取响应流的工具，放在外面方便 finally 清理

  try {
    // 向 DeepSeek 发送 HTTP POST 请求。
    // await fetch 会等到 DeepSeek 返回响应头；响应正文还会在后面的循环中逐块读取。
    const response = await fetch(DEEPSEEK_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`, // Key 只放在请求头，不进 URL
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: input.prompt }],
        stream: true, // 让 DeepSeek 边生成边返回分片
        // DeepSeek 不写 thinking 时默认打开思考。关闭时也要明确写成 disabled
        thinking: { type: thinkingEnabled ? 'enabled' : 'disabled' },
      }),
      signal: controller.signal, // controller.abort() 后，fetch 会通过这个信号停止
    });
    resetIdleTimer(); // 已经收到响应头，重新开始计算空闲时间

    // 失败时对方通常返回一整份 JSON；网关出错时也可能返回 HTML
    if (!response.ok) {
      let message = `DeepSeek 调用失败（${response.status}）`; // 读不出具体原因时，至少保留 HTTP 状态码
      const raw = await response.text(); // 先按普通文本读出错误内容
      try {
        const payload = JSON.parse(raw) as { error?: { message?: unknown } } | null;
        const detail = payload?.error?.message;
        if (typeof detail === 'string' && detail) {
          message = detail; // DeepSeek 给出了具体原因，例如 Key 无效
        }
      } catch {
        // 错误内容不是 JSON，继续使用带状态码的默认错误
      }
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error('DeepSeek 没有返回流');
    }

    reader = response.body.getReader(); // 从响应流里一块块读取
    const decoder = new TextDecoder(); // 把字节转成字符串
    let buffer = ''; // 还没收到完整一行的文本
    let text = ''; // 累计的最终回答
    let reasoning = ''; // 累计的思维链
    let finished = false; // 是否收到了 DeepSeek 的结束标记 [DONE]

    // 不断读取 DeepSeek 返回的数据，直到收到 [DONE]、连接关闭或发生错误。
    while (!finished) {
      resetIdleTimer();
      const { done, value } = await reader.read(); // done 为 true 表示对方关闭了流；value 是这次读到的字节
      clearIdleTimer(); // 接下来处理数据，这段时间不算等待 DeepSeek

      let lines: string[];
      if (done) {
        // 流关闭时，把解码器和缓冲区里剩下的最后一行也处理掉
        buffer += decoder.decode();
        lines = takeSseDataLines(buffer + '\n').lines;
      } else {
        // 将字节转换为字符串，并添加到 buffer 中
        // stream: true 会保留被拆开的半个字符。一个中文字符通常占 3 个字节，可能分两次到达。
        buffer += decoder.decode(value, { stream: true });
        // 从 buffer 中提取出每一段 data 内容
        const parsed = takeSseDataLines(buffer);
        // 剩下的内容留到下一次循环再处理
        buffer = parsed.rest;
        lines = parsed.lines;
      }

      for (const data of lines) {
        if (data === '[DONE]') {
          finished = true;
          break;
        }
        if (!data) continue; // 空的 data 行没有内容，直接看下一行

        // 将字符串转换为 JSON 对象
        let chunk: DeepSeekStreamChunk | null;
        try {
          chunk = JSON.parse(data) as DeepSeekStreamChunk | null;
        } catch {
          throw new Error('DeepSeek 返回了无法解析的流式数据');
        }
        if (!chunk || typeof chunk !== 'object') {
          throw new Error('DeepSeek 返回了无法解析的流式数据');
        }
        if (chunk.error?.message) {
          throw new Error(chunk.error.message);
        }

        const choice = chunk.choices?.[0]; // 当前只请求一个回答，所以取第一个
        const delta = choice?.delta;
        // 分片先原样保留，不要在这里 trim，否则会丢掉片段边界上的空格和换行
        const deltaReasoning =
          thinkingEnabled && delta?.reasoning_content ? delta.reasoning_content : '';
        const deltaText = delta?.content ? delta.content : '';
        // 例如原来 text 是「你」，这次 deltaText 是「好」，拼接后 text 变成「你好」。
        // += 把右边的新片段追加到左边字符串的末尾。
        reasoning += deltaReasoning;
        text += deltaText;

        // 只有真的收到了新内容，才通知执行器
        if (deltaText || deltaReasoning) {
          // input.onProgress 就是 executeNode 调用模型时传入的那个函数。
          // 同时传累计内容和本次新增内容：累计内容用于保存快照，新增内容留给后续长连接推送。
          // ?.() 表示传入了这个函数才调用；await 表示等它处理完，再处理下一条数据。
          await input.onProgress?.({
            text,
            reasoning: thinkingEnabled && reasoning ? reasoning : null,
            deltaText,
            deltaReasoning,
          });
        }

        // 先把这一片内容通知出去，再检查停止原因，这样失败时也能保留已生成的内容
        if (choice?.finish_reason) {
          assertNormalFinish(choice.finish_reason);
        }
      }

      if (timeoutMessage !== null) {
        throw new Error(timeoutMessage); // 处理回调期间总时长到了，也不能当成成功
      }
      if (done) break;
    }

    // 循环结束时如果没有收到 [DONE]，说明连接提前断开，不能把已有内容当成完整回答。
    if (!finished) {
      throw new Error('DeepSeek 连接提前结束，回答不完整');
    }

    // 最终回答，去掉两端空白
    const finalText = text.trim();
    // 如果最终回答为空，抛出错误
    if (!finalText) {
      throw new Error('DeepSeek 没有返回文本');
    }

    // 思维链，去掉两端空白
    const finalReasoning = reasoning.trim();
    // 返回最终回答和思维链
    return {
      text: finalText,
      // 思考关闭时，即使流里带回了思维链，也不往外传
      reasoning: thinkingEnabled && finalReasoning ? finalReasoning : null,
    };
  } catch (caught) {
    if (timeoutMessage !== null) {
      throw new Error(timeoutMessage);
    }
    if (caught instanceof Error && caught.name === 'AbortError') {
      throw new Error('DeepSeek 调用超时');
    }
    // 把错误继续抛给 executeNode；executeGraph 会捕获它，并把当前节点记录为失败
    throw caught;
  } finally {
    clearTimeout(totalTimer); // 无论成功失败，都清掉总时长计时器
    clearIdleTimer(); // 清掉空闲计时器
    if (reader) {
      // 提前收到 [DONE] 或中途报错时，关闭还开着的流，释放与 DeepSeek 的连接
      try {
        await reader.cancel();
      } catch {
        // 流本身已经出错时，取消也可能失败；保留原来的执行结果或错误
      }
      reader.releaseLock(); // 释放读取锁，表示这里不再读取这个流
    }
  }
}
