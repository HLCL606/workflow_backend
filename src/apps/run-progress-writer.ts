/**
 * 节点运行记录的保存逻辑。
 * AppsService.finishRun → new RunProgressWriter(...)，每次工作流运行创建一个实例。
 * executeGraph → onNodeEvent → handle(event)，每个节点事件都从 handle 进入。
 *
 * 示例：LLM 在 0 秒返回第一片，立即保存；0.2 秒和 0.4 秒又返回内容，
 * 内存只保留 0.4 秒的最新累计内容；约 1 秒时写入数据库。
 * 如果 0.6 秒时模型已经结束，就取消定时器，立即保存最终结果。
 */
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { NodeExecResult } from './graph-executor.js';

// 模型生成过程中，同一个节点的中间内容大约每 1 秒保存一次
export const NODE_PROGRESS_SAVE_INTERVAL_MS = 1_000;

// 每个节点在内存里维护的保存状态
type NodeWriteState = {
  latest: NodeExecResult; // 这个节点最新一次的事件，意外失败时用它补存内容
  lastProgressSavedAt: number | null; // 上次保存中间进度的时间；还没保存过中间进度时为 null
  pending: NodeExecResult | null; // 还没写进数据库的最新中间进度
  timer: ReturnType<typeof setTimeout> | null; // 到时间后补存 pending 的定时器
  settled: boolean; // 这个节点的成功或失败状态是否已经成功写入数据库
};

/**
 * 用户点击运行后，AppsService 为这一次运行创建一个 RunProgressWriter。
 * 执行器每通知一次节点变化，AppsService 就把事件交给 handle。
 * 节点开始、第一次生成内容、节点结束时立即写库；中间进度合并后定时写库。
 * 运行详情页查询数据库时，看到的就是这里保存的节点状态和内容。
 */
export class RunProgressWriter {
  private readonly nodes = new Map<string, NodeWriteState>(); // key 是画布节点 id，例如 llm-1
  private queue: Promise<void> = Promise.resolve(); // 所有写库操作排成一队，保证先发生的先写入
  private failure: { error: unknown } | null = null; // 记录第一次写库失败；用对象包一层，是为了区分「没有失败」

  // prisma：AppsService 正在使用的数据库客户端。runId：当前这一次工作流运行的 id
  // 构造函数参数前写 private readonly，TypeScript 会自动把参数保存为这个对象的属性，
  // 类里面可以用 this.prisma 和 this.runId 读取。
  constructor(
    private readonly prisma: PrismaService,
    private readonly runId: string,
  ) {}

  /** 接收执行器发出的一个节点事件，决定立即保存还是稍后合并保存 */
  async handle(event: NodeExecResult): Promise<void> {
    // event 由 graph-executor.ts 创建，包含节点 id、状态、输入和输出。先查这个节点之前是否已经创建过记录。
    const existing = this.nodes.get(event.nodeId);
    if (existing) {
      existing.latest = event; // 先记住最新内容，之前的定时保存失败时也能用它收尾
    }
    this.throwIfFailed(); // 之前的定时保存如果失败了，就停止继续执行

    // 第一次收到这个节点的事件：节点刚开始，创建一条运行记录
    if (!existing) {
      const state: NodeWriteState = {
        latest: event,
        lastProgressSavedAt: null,
        pending: null,
        timer: null,
        settled: false,
      };
      this.nodes.set(event.nodeId, state);
      const startedAt = new Date(); // 这个节点自己的开始时间
      await this.enqueue(async () => {
        await this.prisma.nodeRun.create({
          data: {
            runId: this.runId,
            nodeId: event.nodeId,
            nodeType: event.nodeType,
            status: event.status,
            inputJson: event.input as Prisma.InputJsonValue, // 输入只在节点开始时保存一次
            outputJson: event.output === null ? undefined : (event.output as Prisma.InputJsonValue),
            error: event.error,
            startedAt,
            finishedAt: event.status === 'RUNNING' ? null : new Date(),
          },
        });
      });
      return;
    }

    // 节点仍在运行：这是 LLM 生成过程中的中间进度
    if (event.status === 'RUNNING') {
      existing.pending = event; // 只保留最新一份，旧的中间进度不需要再写
      // Date.now() 返回当前时间的毫秒数，用来计算距离上次保存过了多久。
      const now = Date.now();

      // 第一片内容立即保存，让用户尽快看到输出；距离上次保存满 1 秒也立即保存
      if (
        existing.lastProgressSavedAt === null ||
        now - existing.lastProgressSavedAt >= NODE_PROGRESS_SAVE_INTERVAL_MS
      ) {
        await this.flush(event.nodeId, existing);
        return;
      }

      // 还没到 1 秒：安排一次稍后保存。已经安排过就继续用原来的定时器
      if (existing.timer === null) {
        const delay = NODE_PROGRESS_SAVE_INTERVAL_MS - (now - existing.lastProgressSavedAt);
        // setTimeout 只登记一个稍后执行的函数，不会停在这里等待；登记后 handle 就返回，模型可以继续接收内容。
        existing.timer = setTimeout(() => {
          existing.timer = null;
          // 定时器里的错误会记录到 failure，这里接住它，避免出现未处理的 Promise 错误
          void this.flush(event.nodeId, existing).catch(() => undefined);
        }, delay);
      }
      return;
    }

    // 节点成功或失败：取消待执行的中间保存，立即写入最终状态
    this.clearTimer(existing);
    existing.pending = null;
    await this.enqueue(async () => {
      await this.prisma.nodeRun.update({
        // runId_nodeId 是 Prisma 根据数据库唯一约束生成的查询名称：用运行 id 和节点 id 定位唯一一条记录。
        where: { runId_nodeId: { runId: this.runId, nodeId: event.nodeId } },
        data: {
          status: event.status,
          // 没有输出时不改数据库里原有的输出，保留之前保存过的内容
          outputJson: event.output === null ? undefined : (event.output as Prisma.InputJsonValue),
          error: event.error,
          finishedAt: new Date(),
        },
      });
    });
    existing.settled = true; // 上面的写库成功后，才标记这个节点已经收尾
  }

  /** 整张图执行完后调用：等所有写库结束，并检查有没有保存失败 */
  async finish(): Promise<void> {
    for (const [nodeId, state] of this.nodes) {
      this.clearTimer(state);
      if (state.pending && !state.settled && !this.failure) {
        await this.flush(nodeId, state);
      }
    }
    await this.queue; // 等待队列里最后一次写库完成
    this.throwIfFailed();
  }

  /**
   * 运行发生意外错误时调用。
   * 把还没有收尾的节点标成失败，并保存内存里最新的内容，避免节点一直显示运行中。
   */
  async abort(): Promise<void> {
    for (const state of this.nodes.values()) {
      this.clearTimer(state);
      state.pending = null;
    }
    await this.queue; // 等已经开始的写库结束，防止旧内容覆盖后面的收尾结果

    let cleanupError: { error: unknown } | null = null;
    for (const [nodeId, state] of this.nodes) {
      if (state.settled) continue; // 已经保存了成功或失败的节点保持原样
      const latest = state.latest;
      try {
        await this.prisma.nodeRun.updateMany({
          // 只修改这次运行中仍处于运行状态的这个节点；如果最初创建失败，这里不会改到任何记录
          where: { runId: this.runId, nodeId, status: 'RUNNING' },
          data: {
            status: 'FAILED',
            outputJson:
              latest.output === null ? undefined : (latest.output as Prisma.InputJsonValue),
            error: latest.error ?? '运行过程中保存或执行失败',
            finishedAt: new Date(),
          },
        });
      } catch (error) {
        // 一个节点收尾失败，继续处理其他节点，最后再把错误交给 AppsService 记录
        if (!cleanupError) cleanupError = { error };
      }
    }
    if (cleanupError) throw cleanupError.error;
  }

  /** 把某个节点尚未保存的最新中间进度写进数据库 */
  private async flush(nodeId: string, state: NodeWriteState): Promise<void> {
    this.clearTimer(state);
    const pending = state.pending;
    if (!pending) return;
    state.pending = null;
    state.lastProgressSavedAt = Date.now();

    await this.enqueue(async () => {
      await this.prisma.nodeRun.update({
        where: { runId_nodeId: { runId: this.runId, nodeId } },
        data: {
          // 中间进度只更新输出；输入、开始时间都保持节点开始时的值
          outputJson:
            pending.output === null ? undefined : (pending.output as Prisma.InputJsonValue),
        },
      });
    });
  }

  /** 把一次写库操作放到队列末尾，前一次结束后再执行 */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const result = this.queue.then(task); // task 是调用方传进来的、真正写数据库的函数
    this.queue = result.catch((error: unknown) => {
      // 队列自己吞掉错误，保证后续收尾还能继续；错误另存起来交给上层
      if (!this.failure) this.failure = { error };
    });
    return result; // 调用方等待 result，仍然能知道这次写库是否失败
  }

  // 取消这个节点尚未执行的定时保存。节点结束或立即保存时调用，避免旧定时器稍后再次写入。
  private clearTimer(state: NodeWriteState): void {
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }

  // 如果之前任何一次写库失败，就把记录下来的错误抛出，让 AppsService.finishRun 进入失败收尾。
  private throwIfFailed(): void {
    if (this.failure) throw this.failure.error;
  }
}
