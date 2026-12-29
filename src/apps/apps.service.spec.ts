import { Logger } from '@nestjs/common';
import { AppsService } from './apps.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CredentialsService } from '../credentials/credentials.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';
import { callDeepSeekChat } from '../llm/deepseek.client.js';

vi.mock('../llm/deepseek.client.js', () => ({
  callDeepSeekChat: vi.fn(),
}));

const graphV1 = {
  nodes: [
    {
      id: 'start-1',
      type: 'start',
      position: { x: 80, y: 120 },
      data: { title: '开始' },
    },
    {
      id: 'end-1',
      type: 'end',
      position: { x: 360, y: 120 },
      data: { title: '结束' },
    },
  ],
  edges: [{ id: 'e1', source: 'start-1', target: 'end-1' }],
  viewport: { x: 0, y: 0, zoom: 1 },
};

describe('AppsService.getVersion', () => {
  const prisma = {
    app: { findFirst: vi.fn() },
    workflowVersion: { findFirst: vi.fn() },
  };
  const credentials = {};
  const service = new AppsService(
    prisma as unknown as PrismaService,
    credentials as unknown as CredentialsService,
  );

  beforeEach(() => {
    prisma.app.findFirst.mockReset();
    prisma.workflowVersion.findFirst.mockReset();
  });

  it('能读到本应用某一版冻住的图', async () => {
    prisma.app.findFirst
      .mockResolvedValueOnce({ id: 'app-1' })
      .mockResolvedValueOnce({ publishedVersionId: 'ver-2' });
    prisma.workflowVersion.findFirst.mockResolvedValue({
      id: 'ver-1',
      appId: 'app-1',
      version: 1,
      graphJson: graphV1,
      createdAt: new Date('2026-12-27T06:00:00.000Z'),
    });

    await expect(service.getVersion('user-1', 'app-1', 'ver-1')).resolves.toEqual({
      id: 'ver-1',
      appId: 'app-1',
      version: 1,
      graph: graphV1,
      createdAt: '2026-12-27T06:00:00.000Z',
      current: false,
    });
    expect(prisma.workflowVersion.findFirst).toHaveBeenCalledWith({
      where: { id: 'ver-1', appId: 'app-1' },
    });
  });

  it('当前生效版本会标成 current', async () => {
    prisma.app.findFirst
      .mockResolvedValueOnce({ id: 'app-1' })
      .mockResolvedValueOnce({ publishedVersionId: 'ver-2' });
    prisma.workflowVersion.findFirst.mockResolvedValue({
      id: 'ver-2',
      appId: 'app-1',
      version: 2,
      graphJson: graphV1,
      createdAt: new Date('2026-12-27T07:00:00.000Z'),
    });

    await expect(service.getVersion('user-1', 'app-1', 'ver-2')).resolves.toMatchObject({
      id: 'ver-2',
      version: 2,
      current: true,
    });
  });

  it('版本不属于这个应用时返回 404', async () => {
    prisma.app.findFirst.mockResolvedValue({ id: 'app-1' });
    prisma.workflowVersion.findFirst.mockResolvedValue(null);

    try {
      await service.getVersion('user-1', 'app-1', 'ver-other');
      throw new Error('应当抛出 404');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect((error as AppException).getStatus()).toBe(404);
      expect((error as AppException).getResponse()).toMatchObject({
        errorCode: ErrorCode.VERSION_NOT_FOUND,
      });
    }
  });
});

describe('AppsService.createPublishedRun', () => {
  const prisma = {
    app: { findFirst: vi.fn() },
    workflowRun: { create: vi.fn(), update: vi.fn() },
    nodeRun: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(),
  };
  const credentials = {};
  const service = new AppsService(
    prisma as unknown as PrismaService,
    credentials as unknown as CredentialsService,
  );

  beforeEach(() => {
    prisma.app.findFirst.mockReset();
    prisma.workflowRun.create.mockReset();
    prisma.workflowRun.update.mockReset();
    prisma.nodeRun.create.mockReset();
    prisma.nodeRun.update.mockReset();
    prisma.nodeRun.updateMany.mockReset();
    prisma.$transaction.mockReset();
    prisma.workflowRun.update.mockResolvedValue({});
    prisma.nodeRun.create.mockResolvedValue({});
    prisma.nodeRun.update.mockResolvedValue({});
    prisma.nodeRun.updateMany.mockResolvedValue({ count: 0 });
    prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) =>
      fn(prisma),
    );
  });

  it('还没发布时返回 APP_NOT_PUBLISHED', async () => {
    prisma.app.findFirst
      .mockResolvedValueOnce({ id: 'app-1' })
      .mockResolvedValueOnce({ publishedVersion: null });

    try {
      await service.createPublishedRun('user-1', 'app-1', {});
      throw new Error('应当提示尚未发布');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect((error as AppException).getStatus()).toBe(400);
      expect((error as AppException).getResponse()).toMatchObject({
        errorCode: ErrorCode.APP_NOT_PUBLISHED,
      });
    }
    expect(prisma.workflowRun.create).not.toHaveBeenCalled();
  });

  it('运行当前发布版本时记下版本号', async () => {
    prisma.app.findFirst.mockResolvedValueOnce({ id: 'app-1' }).mockResolvedValueOnce({
      publishedVersion: {
        id: 'ver-1',
        appId: 'app-1',
        version: 1,
        graphJson: graphV1,
      },
    });
    prisma.workflowRun.create.mockResolvedValue({
      id: 'run-1',
      appId: 'app-1',
      status: 'PENDING',
      error: null,
      createdAt: new Date('2026-12-28T02:00:00.000Z'),
      workflowVersionId: 'ver-1',
      workflowVersion: { version: 1 },
    });

    await expect(service.createPublishedRun('user-1', 'app-1', {})).resolves.toMatchObject({
      id: 'run-1',
      source: 'published',
      version: 1,
      workflowVersionId: 'ver-1',
      status: 'PENDING',
    });
    expect(prisma.workflowRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          appId: 'app-1',
          workflowVersionId: 'ver-1',
        }),
      }),
    );
    await vi.waitFor(() => {
      expect(prisma.workflowRun.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'SUCCEEDED' }),
        }),
      );
    });
  });
});

describe('AppsService.listRuns', () => {
  const prisma = {
    app: { findFirst: vi.fn() },
    workflowRun: { count: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  const credentials = {};
  const service = new AppsService(
    prisma as unknown as PrismaService,
    credentials as unknown as CredentialsService,
  );

  beforeEach(() => {
    prisma.app.findFirst.mockReset();
    prisma.workflowRun.count.mockReset();
    prisma.workflowRun.findMany.mockReset();
    prisma.$transaction.mockReset();
    prisma.app.findFirst.mockResolvedValue({ id: 'app-1' });
    prisma.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
  });

  it('列表只返回摘要，并区分草稿和发布版本', async () => {
    prisma.workflowRun.count.mockResolvedValue(2);
    prisma.workflowRun.findMany.mockResolvedValue([
      {
        id: 'run-2',
        status: 'SUCCEEDED',
        error: null,
        createdAt: new Date('2026-12-28T03:00:00.000Z'),
        workflowVersionId: 'ver-1',
        workflowVersion: { version: 1 },
      },
      {
        id: 'run-1',
        status: 'FAILED',
        error: '缺少变量：start-1.name',
        createdAt: new Date('2026-12-28T02:00:00.000Z'),
        workflowVersionId: null,
        workflowVersion: null,
      },
    ]);

    await expect(
      service.listRuns('user-1', 'app-1', { page: 1, pageSize: 20, source: 'all' }),
    ).resolves.toEqual({
      items: [
        {
          id: 'run-2',
          status: 'SUCCEEDED',
          source: 'published',
          workflowVersionId: 'ver-1',
          version: 1,
          error: null,
          createdAt: '2026-12-28T03:00:00.000Z',
        },
        {
          id: 'run-1',
          status: 'FAILED',
          source: 'draft',
          workflowVersionId: null,
          version: null,
          error: '缺少变量：start-1.name',
          createdAt: '2026-12-28T02:00:00.000Z',
        },
      ],
      page: 1,
      pageSize: 20,
      total: 2,
    });
    expect(prisma.workflowRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { appId: 'app-1' },
        orderBy: { createdAt: 'desc' },
        skip: 0,
        take: 20,
      }),
    );
  });

  it('可以只看草稿试运行，并按页跳过前面的记录', async () => {
    prisma.workflowRun.count.mockResolvedValue(3);
    prisma.workflowRun.findMany.mockResolvedValue([]);

    await service.listRuns('user-1', 'app-1', { page: 2, pageSize: 1, source: 'draft' });

    expect(prisma.workflowRun.count).toHaveBeenCalledWith({
      where: { appId: 'app-1', workflowVersionId: null },
    });
    expect(prisma.workflowRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { appId: 'app-1', workflowVersionId: null },
        skip: 1,
        take: 1,
      }),
    );
  });

  it('已发布运行只查带版本 id 的记录', async () => {
    prisma.workflowRun.count.mockResolvedValue(0);
    prisma.workflowRun.findMany.mockResolvedValue([]);

    await service.listRuns('user-1', 'app-1', { page: 1, pageSize: 20, source: 'published' });

    expect(prisma.workflowRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { appId: 'app-1', workflowVersionId: { not: null } },
      }),
    );
  });

  it('没有这个应用的访问权限时返回 404', async () => {
    prisma.app.findFirst.mockResolvedValue(null);

    try {
      await service.listRuns('user-2', 'app-1', { page: 1, pageSize: 20, source: 'all' });
      throw new Error('应当抛出 404');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect((error as AppException).getStatus()).toBe(404);
      expect((error as AppException).getResponse()).toMatchObject({
        errorCode: ErrorCode.APP_NOT_FOUND,
      });
    }
    expect(prisma.workflowRun.findMany).not.toHaveBeenCalled();
  });
});

describe('AppsService.createRun progress', () => {
  const llmGraph = {
    nodes: [
      {
        id: 'start-1',
        type: 'start',
        position: { x: 80, y: 120 },
        data: { title: '开始' },
      },
      {
        id: 'llm-1',
        type: 'llm',
        position: { x: 240, y: 120 },
        data: {
          title: 'LLM',
          provider: 'deepseek',
          model: 'deepseek-flash',
          prompt: '请介绍 {{start-1.name}}',
          thinking: true,
        },
      },
      {
        id: 'end-1',
        type: 'end',
        position: { x: 420, y: 120 },
        data: { title: '结束' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start-1', target: 'llm-1' },
      { id: 'e2', source: 'llm-1', target: 'end-1' },
    ],
    viewport: { x: 0, y: 0, zoom: 1 },
  };

  const prisma = {
    app: { findFirst: vi.fn() },
    workflowDraft: { findUnique: vi.fn() },
    workflowRun: { create: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
    nodeRun: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), createMany: vi.fn() },
  };
  const credentials = { getPlainApiKey: vi.fn() };
  const service = new AppsService(
    prisma as unknown as PrismaService,
    credentials as unknown as CredentialsService,
  );

  beforeEach(() => {
    prisma.app.findFirst.mockReset();
    prisma.workflowDraft.findUnique.mockReset();
    prisma.workflowRun.create.mockReset();
    prisma.workflowRun.update.mockReset();
    prisma.workflowRun.findFirst.mockReset();
    prisma.nodeRun.create.mockReset();
    prisma.nodeRun.update.mockReset();
    prisma.nodeRun.updateMany.mockReset();
    prisma.nodeRun.createMany.mockReset();
    credentials.getPlainApiKey.mockReset();
    vi.mocked(callDeepSeekChat).mockReset();
  });

  function setupRun() {
    const nodeRows = new Map<string, Record<string, unknown>>();
    const state = { runStatus: 'PENDING' };

    prisma.app.findFirst.mockResolvedValue({ id: 'app-1' });
    prisma.workflowDraft.findUnique.mockResolvedValue({ graphJson: llmGraph });
    prisma.workflowRun.create.mockResolvedValue({
      id: 'run-1',
      appId: 'app-1',
      status: 'PENDING',
      error: null,
      createdAt: new Date('2026-12-28T05:30:00.000Z'),
      workflowVersionId: null,
    });
    prisma.workflowRun.update.mockImplementation(async ({ data }: { data: { status: string } }) => {
      state.runStatus = data.status;
      return {};
    });

    const apply = (nodeId: string, data: Record<string, unknown>) => {
      const previous = nodeRows.get(nodeId);
      if (!previous) throw new Error('节点记录不存在');
      const defined = Object.fromEntries(
        Object.entries(data).filter(([, value]) => value !== undefined),
      );
      nodeRows.set(nodeId, { ...previous, ...defined });
    };

    prisma.nodeRun.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => {
        const nodeId = String(data.nodeId);
        if (nodeRows.has(nodeId)) throw new Error('重复创建节点记录');
        nodeRows.set(nodeId, { ...data });
        return {};
      },
    );
    prisma.nodeRun.update.mockImplementation(
      async ({
        where,
        data,
      }: {
        where: { runId_nodeId: { runId: string; nodeId: string } };
        data: Record<string, unknown>;
      }) => {
        apply(where.runId_nodeId.nodeId, data);
        return {};
      },
    );
    prisma.nodeRun.updateMany.mockImplementation(
      async ({
        where,
        data,
      }: {
        where: { nodeId: string; status: string };
        data: Record<string, unknown>;
      }) => {
        const row = nodeRows.get(where.nodeId);
        if (!row || row.status !== where.status) return { count: 0 };
        apply(where.nodeId, data);
        return { count: 1 };
      },
    );
    prisma.nodeRun.createMany.mockResolvedValue({ count: 0 });
    prisma.workflowRun.findFirst.mockImplementation(async () => ({
      id: 'run-1',
      appId: 'app-1',
      status: state.runStatus,
      error: null,
      createdAt: new Date('2026-12-28T05:30:00.000Z'),
      workflowVersionId: null,
      workflowVersion: null,
      graphJson: llmGraph,
      nodeRuns: [...nodeRows.values()].map((row) => ({
        nodeId: row.nodeId,
        nodeType: row.nodeType,
        status: row.status,
        inputJson: row.inputJson,
        outputJson: row.outputJson ?? null,
        error: row.error ?? null,
      })),
    }));
    credentials.getPlainApiKey.mockResolvedValue('sk-test-deepseek-key');
    return { nodeRows, state };
  }

  const progress = (text: string) => ({
    text,
    reasoning: '先想',
    deltaText: text,
    deltaReasoning: '',
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('模型还在生成时，查询能看到节点的进行中输出', async () => {
    let releaseModel!: () => void;
    const modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    const { nodeRows, state } = setupRun();
    vi.mocked(callDeepSeekChat).mockImplementation(async ({ onProgress }) => {
      await onProgress?.(progress('正在'));
      await modelGate;
      await onProgress?.(progress('完成'));
      return { text: '完成', reasoning: '先想' };
    });

    await expect(service.createRun('user-1', 'app-1', { name: '阿良' })).resolves.toMatchObject({
      id: 'run-1',
      status: 'PENDING',
    });

    await vi.waitFor(() => {
      expect(nodeRows.get('llm-1')).toMatchObject({
        status: 'RUNNING',
        outputJson: { text: '正在', reasoning: '先想' },
      });
    });

    await expect(service.getRun('user-1', 'app-1', 'run-1')).resolves.toMatchObject({
      status: 'RUNNING',
      output: null,
      nodes: expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'llm-1',
          status: 'RUNNING',
          output: { text: '正在', reasoning: '先想' },
        }),
      ]),
    });

    releaseModel();

    await vi.waitFor(() => {
      expect(state.runStatus).toBe('SUCCEEDED');
    });
    expect(prisma.nodeRun.createMany).not.toHaveBeenCalled();
    expect(prisma.nodeRun.create).toHaveBeenCalledTimes(3);
    expect(nodeRows.get('llm-1')).toMatchObject({
      status: 'SUCCEEDED',
      outputJson: { text: '完成', reasoning: '先想' },
    });
    for (const [args] of prisma.nodeRun.update.mock.calls) {
      expect(args.data).not.toHaveProperty('inputJson');
    }
  });

  it('连续进度合并保存，模型暂停时也会补存最新内容', async () => {
    vi.useFakeTimers();
    const { nodeRows, state } = setupRun();
    let releaseModel!: () => void;
    const modelGate = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    vi.mocked(callDeepSeekChat).mockImplementation(async ({ onProgress }) => {
      await onProgress?.(progress('一'));
      await onProgress?.(progress('一二'));
      await onProgress?.(progress('一二三'));
      await modelGate;
      await onProgress?.(progress('一二三四'));
      return { text: '一二三四', reasoning: '先想' };
    });

    await service.createRun('user-1', 'app-1', { name: '阿良' });
    await vi.advanceTimersByTimeAsync(0);

    const llmUpdates = () =>
      prisma.nodeRun.update.mock.calls.filter(
        ([args]) => args.where.runId_nodeId.nodeId === 'llm-1',
      );
    expect(llmUpdates()).toHaveLength(1);
    expect(nodeRows.get('llm-1')?.outputJson).toEqual({ text: '一', reasoning: '先想' });

    await vi.advanceTimersByTimeAsync(1000);
    expect(llmUpdates()).toHaveLength(2);
    expect(nodeRows.get('llm-1')?.outputJson).toEqual({ text: '一二三', reasoning: '先想' });

    releaseModel();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.runStatus).toBe('SUCCEEDED');
    expect(nodeRows.get('llm-1')).toMatchObject({
      status: 'SUCCEEDED',
      outputJson: { text: '一二三四', reasoning: '先想' },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('模型中途失败时保存尚未写入的最新部分内容', async () => {
    const { nodeRows, state } = setupRun();
    vi.mocked(callDeepSeekChat).mockImplementation(async ({ onProgress }) => {
      await onProgress?.(progress('一'));
      await onProgress?.(progress('一二'));
      throw new Error('DeepSeek 连接提前结束，回答不完整');
    });

    await service.createRun('user-1', 'app-1', { name: '阿良' });
    await vi.waitFor(() => expect(state.runStatus).toBe('FAILED'));

    expect(nodeRows.get('llm-1')).toMatchObject({
      status: 'FAILED',
      outputJson: { text: '一二', reasoning: '先想' },
      error: 'DeepSeek 连接提前结束，回答不完整',
    });
    expect(nodeRows.has('end-1')).toBe(false);
  });

  it('保存成功结果失败时记录日志，并收尾未完成的节点', async () => {
    const { nodeRows, state } = setupRun();
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const original = prisma.nodeRun.update.getMockImplementation()!;
    prisma.nodeRun.update.mockImplementation(async (args) => {
      if (args.where.runId_nodeId.nodeId === 'llm-1' && args.data.status === 'SUCCEEDED') {
        throw new Error('数据库暂时不可用');
      }
      return original(args);
    });
    vi.mocked(callDeepSeekChat).mockResolvedValue({ text: '完整回答', reasoning: null });

    await service.createRun('user-1', 'app-1', { name: '阿良' });
    await vi.waitFor(() => expect(state.runStatus).toBe('FAILED'));

    expect(log).toHaveBeenCalledWith(expect.stringContaining('数据库暂时不可用'));
    expect(
      prisma.nodeRun.update.mock.calls.filter(
        ([args]) => args.where.runId_nodeId.nodeId === 'llm-1',
      ),
    ).toHaveLength(1);
    expect(nodeRows.get('llm-1')).toMatchObject({
      status: 'FAILED',
      outputJson: { text: '完整回答', reasoning: null },
    });
    expect(nodeRows.get('start-1')?.status).toBe('SUCCEEDED');
  });

  it('定时保存中间进度失败时，整次运行失败', async () => {
    vi.useFakeTimers();
    const { nodeRows, state } = setupRun();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const original = prisma.nodeRun.update.getMockImplementation()!;
    let failNext = false;
    prisma.nodeRun.update.mockImplementation(async (args) => {
      if (failNext) {
        failNext = false;
        throw new Error('定时保存失败');
      }
      return original(args);
    });
    let releaseModel!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    vi.mocked(callDeepSeekChat).mockImplementation(async ({ onProgress }) => {
      await onProgress?.(progress('一'));
      await onProgress?.(progress('一二'));
      failNext = true;
      await gate;
      await onProgress?.(progress('一二三'));
      return { text: '一二三', reasoning: '先想' };
    });

    await service.createRun('user-1', 'app-1', { name: '阿良' });
    await vi.advanceTimersByTimeAsync(1000);
    releaseModel();
    await vi.advanceTimersByTimeAsync(0);

    expect(state.runStatus).toBe('FAILED');
    expect(nodeRows.get('llm-1')).toMatchObject({
      status: 'FAILED',
      outputJson: { text: '一二三', reasoning: '先想' },
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
