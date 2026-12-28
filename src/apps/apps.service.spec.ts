import { AppsService } from './apps.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CredentialsService } from '../credentials/credentials.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';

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
    nodeRun: { createMany: vi.fn() },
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
    prisma.nodeRun.createMany.mockReset();
    prisma.$transaction.mockReset();
    prisma.workflowRun.update.mockResolvedValue({});
    prisma.nodeRun.createMany.mockResolvedValue({ count: 0 });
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
    prisma.app.findFirst
      .mockResolvedValueOnce({ id: 'app-1' })
      .mockResolvedValueOnce({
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
  });
});
