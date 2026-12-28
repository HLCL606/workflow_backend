import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';
import { defaultGraph } from './default-graph.js';
import { graphSchema, type Graph } from './graph.schemas.js';
import { checkRunnableGraph } from './graph-validator.js';
import { Prisma } from '../generated/prisma/client.js';
import { checkGraphCatalog } from './graph-catalog.js';
import { CredentialsService } from '../credentials/credentials.service.js';
import { callDeepSeekChat } from '../llm/deepseek.client.js';

import type {
  CreateAppInput,
  CreateRunInput,
  SaveDraftInput,
  UpdateAppInput,
  ListRunsQuery,
} from './apps.schemas.js';
import { executeGraph, type JsonObject } from './graph-executor.js';

@Injectable()
export class AppsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: CredentialsService,
  ) {}

  /** 获取应用列表 */
  async list(userId: string) {
    const apps = await this.prisma.app.findMany({
      where: {
        deletedAt: null,
        workspace: {
          members: { some: { userId } },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return apps.map((app) => this.toResponse(app));
  }

  /** 创建应用 */
  async create(userId: string, input: CreateAppInput) {
    const workspace = await this.prisma.workspace.findFirst({
      where: { ownerId: userId },
      select: { id: true },
    });

    if (!workspace) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '个人空间不存在');
    }

    const app = await this.prisma.$transaction(async (tx) => {
      const created = await tx.app.create({
        data: {
          workspaceId: workspace.id,
          name: input.name,
          description: input.description,
        },
      });

      await tx.workflowDraft.create({
        data: {
          appId: created.id,
          graphJson: defaultGraph,
          revision: 1,
        },
      });

      return created;
    });

    return this.toResponse(app);
  }

  /** 更新应用 */
  async update(userId: string, appId: string, input: UpdateAppInput) {
    await this.assertAppAccess(userId, appId);

    const app = await this.prisma.app.update({
      where: { id: appId },
      data: {
        name: input.name,
        description: input.description,
      },
    });

    return this.toResponse(app);
  }

  /** 删除应用 */
  async remove(userId: string, appId: string) {
    await this.assertAppAccess(userId, appId);

    await this.prisma.app.update({
      where: { id: appId },
      data: { deletedAt: new Date() },
    });

    return { id: appId };
  }

  /** 断言用户有访问应用的权限 */
  private async assertAppAccess(userId: string, appId: string) {
    const app = await this.prisma.app.findFirst({
      where: {
        id: appId,
        deletedAt: null,
        workspace: {
          members: { some: { userId } },
          //some：至少有一个成员。
          //members：空间成员。
          //userId：用户 id。
        },
      },
      select: { id: true },
    });

    if (!app) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用不存在');
    }
  }

  /** 获取应用草稿 */
  async getDraft(userId: string, appId: string) {
    await this.assertAppAccess(userId, appId);

    const draft = await this.prisma.workflowDraft.findUnique({
      where: { appId },
    });

    if (!draft) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用草稿不存在');
    }

    return this.toDraftResponse(draft);
  }

  /** 保存应用草稿 */
  async saveDraft(userId: string, appId: string, input: SaveDraftInput) {
    // 断言用户有访问应用的权限
    await this.assertAppAccess(userId, appId);

    // 保存前确认：已经填写的供应商和模型必须来自目录
    const catalogCheck = checkGraphCatalog(input.graph);
    if (!catalogCheck.ok) {
      throw new AppException(400, ErrorCode.GRAPH_CATALOG_INVALID, catalogCheck.message);
    }

    // 更新草稿
    const updated = await this.prisma.workflowDraft.updateMany({
      //updateMany：更新多条记录。
      where: {
        appId,
        revision: input.revision,
      },
      data: {
        graphJson: input.graph,
        revision: { increment: 1 }, //increment：递增。revision 字段加 1。
      },
    });

    if (updated.count === 0) {
      //count 是这次 UPDATE 命中的行数
      const draft = await this.prisma.workflowDraft.findUnique({
        where: { appId },
        select: { id: true },
      });

      if (!draft) {
        throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用草稿不存在');
      }

      throw new AppException(409, ErrorCode.DRAFT_REVISION_CONFLICT, '草稿已被更新，请刷新后重试');
    }

    const draft = await this.prisma.workflowDraft.findUniqueOrThrow({
      where: { appId },
    });

    return this.toDraftResponse(draft);
  }

  /** 发布：把当前已保存的草稿冻成新版本，并把它设为当前生效版本 */
  async publish(userId: string, appId: string) {
    await this.assertAppAccess(userId, appId);

    const draft = await this.prisma.workflowDraft.findUnique({
      where: { appId },
    });

    if (!draft) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用草稿不存在');
    }

    const graph: Graph = graphSchema.parse(draft.graphJson);

    // 发布出去的图必须能跑，并且供应商/模型来自目录
    const catalogCheck = checkGraphCatalog(graph);
    if (!catalogCheck.ok) {
      throw new AppException(400, ErrorCode.GRAPH_CATALOG_INVALID, catalogCheck.message);
    }

    const runnableCheck = checkRunnableGraph(graph);
    if (!runnableCheck.ok) {
      throw new AppException(400, ErrorCode.GRAPH_NOT_RUNNABLE, runnableCheck.message);
    }

    const published = await this.prisma.$transaction(async (tx) => {
      // 版本号按这个应用自己的历史往上加：第一版是 1
      const last = await tx.workflowVersion.findFirst({
        where: { appId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const nextVersion = (last?.version ?? 0) + 1;

      const version = await tx.workflowVersion.create({
        data: {
          appId,
          version: nextVersion,
          graphJson: graph as Prisma.InputJsonValue, // 冻住当时的图，以后不改这行
          publishedBy: userId,
        },
      });

      // 当前默认对外使用的版本，改成刚发布的这一版。旧版本行还留着
      await tx.app.update({
        where: { id: appId },
        data: { publishedVersionId: version.id },
      });

      return version;
    });

    return this.toVersionResponse(published);
  }

  /** 读取当前生效的发布版本。还没发布过就返回 null，方便页面显示「尚未发布」 */
  async getPublished(userId: string, appId: string) {
    await this.assertAppAccess(userId, appId);

    const app = await this.prisma.app.findFirst({
      where: { id: appId, deletedAt: null },
      select: {
        publishedVersion: true, // 顺着 publishedVersionId 把当前那一版取出来
      },
    });

    if (!app) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用不存在');
    }

    return {
      published: app.publishedVersion ? this.toVersionResponse(app.publishedVersion) : null,
    };
  }

  /** 列出这个应用的发布历史。新版本在前，并标出当前生效的那一版 */
  async listVersions(userId: string, appId: string) {
    await this.assertAppAccess(userId, appId);

    const app = await this.prisma.app.findFirst({
      where: { id: appId, deletedAt: null },
      select: { publishedVersionId: true }, // 这次只要当前生效版本的 id，用来做标记
    });

    if (!app) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用不存在');
    }

    const versions = await this.prisma.workflowVersion.findMany({
      where: { appId },
      orderBy: { version: 'desc' }, // 版本号大的在前
      select: {
        id: true,
        version: true,
        createdAt: true,
      },
    });

    return versions.map((item) => ({
      id: item.id,
      version: item.version,
      createdAt: item.createdAt.toISOString(),
      current: item.id === app.publishedVersionId, // 和指针相同，就是当前生效版本
    }));
  }

  /** 读取某一版发布。只能看自己有权限的应用下的版本 */
  async getVersion(userId: string, appId: string, versionId: string) {
    await this.assertAppAccess(userId, appId); // 先确认这个人能进这个应用

    const version = await this.prisma.workflowVersion.findFirst({
      where: { id: versionId, appId }, // 版本必须属于当前应用
    });

    if (!version) {
      throw new AppException(404, ErrorCode.VERSION_NOT_FOUND, '发布版本不存在');
    }

    const app = await this.prisma.app.findFirst({
      where: { id: appId, deletedAt: null },
      select: { publishedVersionId: true }, // 这次只要当前生效版本的 id
    });

    if (!app) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用不存在');
    }

    return {
      ...this.toVersionResponse(version), // 带上版本号和当时冻住的整图
      current: version.id === app.publishedVersionId, // 和指针相同，就是当前生效版本
    };
  }

  /** 创建一次运行：先写下 PENDING，马上返回 id，再在当前进程后台执行 */
  async createRun(userId: string, appId: string, input: JsonObject = {}) {
    await this.assertAppAccess(userId, appId);

    const draft = await this.prisma.workflowDraft.findUnique({
      where: { appId },
    });

    if (!draft) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用草稿不存在');
    }

    const graph: Graph = graphSchema.parse(draft.graphJson);
    const check = checkRunnableGraph(graph);
    if (!check.ok) {
      throw new AppException(400, ErrorCode.GRAPH_NOT_RUNNABLE, check.message);
    }

    // 先落库。这时还没有节点日志，status 是 PENDING
    const run = await this.prisma.workflowRun.create({
      data: {
        appId,
        triggeredBy: userId,
        status: 'PENDING',
        graphJson: graph as Prisma.InputJsonValue,
      },
    });

    // 不 await：HTTP 先返回。后台失败也要自己接住，避免变成未处理的 Promise 错误
    void this.finishRun(run.id, userId, graph, input).catch(() => undefined);

    // 草稿试运行没有关联发布版本
    return this.toRunResponse({ ...run, workflowVersion: null }, [], graph);
  }

  /** 访问入口运行当前发布版本。空间成员填写输入，后端执行上次发布时冻结的图 */
  async createPublishedRun(userId: string, appId: string, input: JsonObject = {}) {
    await this.assertAppAccess(userId, appId); // 只有这个应用所在空间的成员能运行

    const app = await this.prisma.app.findFirst({
      where: { id: appId, deletedAt: null },
      select: {
        publishedVersion: true, // 取出当前生效的发布版本
      },
    });

    if (!app) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用不存在');
    }

    const published = app.publishedVersion;
    if (!published) {
      // 还没发布时直接提示，避免把草稿当成正式版本运行
      throw new AppException(400, ErrorCode.APP_NOT_PUBLISHED, '应用尚未发布，请先发布');
    }

    if (published.appId !== appId) {
      throw new AppException(404, ErrorCode.VERSION_NOT_FOUND, '发布版本不存在');
    }

    const graph: Graph = graphSchema.parse(published.graphJson); // 使用发布时冻结的图
    const check = checkRunnableGraph(graph);
    if (!check.ok) {
      throw new AppException(400, ErrorCode.GRAPH_NOT_RUNNABLE, check.message);
    }

    const run = await this.prisma.workflowRun.create({
      data: {
        appId,
        triggeredBy: userId, // 谁发起了这次运行
        status: 'PENDING',
        graphJson: graph as Prisma.InputJsonValue, // 保存这次运行实际使用的图
        workflowVersionId: published.id, // 记下这次运行对应哪一版发布
      },
      include: {
        workflowVersion: { select: { version: true } }, // 返回给页面显示「第几版」
      },
    });

    // 后台执行，接口先返回运行 id
    void this.finishRun(run.id, userId, graph, input).catch(() => undefined);

    return this.toRunResponse(run, [], graph);
  }

  /** 列出这个应用的运行记录。只给摘要，新的在前 */
  async listRuns(userId: string, appId: string, query: ListRunsQuery) {
    await this.assertAppAccess(userId, appId); // 只有这个应用所在空间的成员能看

    const where = {
      appId,
      // draft：草稿试运行，版本 id 为空
      // published：正式运行，版本 id 有值
      // all：不加这个条件
      ...(query.source === 'draft' ? { workflowVersionId: null } : {}),
      ...(query.source === 'published' ? { workflowVersionId: { not: null } } : {}),
    };

    const [total, runs] = await this.prisma.$transaction([
      this.prisma.workflowRun.count({ where }), // 当前筛选下总共有多少条，给分页用
      this.prisma.workflowRun.findMany({
        where,
        orderBy: { createdAt: 'desc' }, // 新的在前
        skip: (query.page - 1) * query.pageSize, // 第 1 页跳过 0 条
        take: query.pageSize,
        select: {
          id: true,
          status: true,
          error: true,
          createdAt: true,
          workflowVersionId: true,
          workflowVersion: { select: { version: true } }, // 页面显示第几版
        },
      }),
    ]);

    return {
      items: runs.map((run) => ({
        id: run.id,
        status: run.status,
        source: run.workflowVersionId === null ? 'draft' : 'published',
        workflowVersionId: run.workflowVersionId,
        version: run.workflowVersion?.version ?? null, // 草稿试运行没有版本号
        error: run.error,
        createdAt: run.createdAt.toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** 查询某一次运行。只能看自己有权限的应用下的记录 */
  async getRun(userId: string, appId: string, runId: string) {
    await this.assertAppAccess(userId, appId);

    const run = await this.prisma.workflowRun.findFirst({
      where: { id: runId, appId }, // 只能查当前应用下的这次运行
      include: {
        nodeRuns: { orderBy: { createdAt: 'asc' } }, // 按执行记录的创建时间返回节点
        workflowVersion: { select: { version: true } }, // 带出这次运行使用的发布版本号
      },
    });

    if (!run) {
      throw new AppException(404, ErrorCode.RUN_NOT_FOUND, '运行记录不存在');
    }

    const graph: Graph = graphSchema.parse(run.graphJson);
    return this.toRunResponse(run, run.nodeRuns, graph);
  }

  /** 后台执行：标成 RUNNING，跑图，再写下每个节点的结果 */
  private async finishRun(runId: string, userId: string, graph: Graph, input: JsonObject) {
    const startedAt = new Date();

    try {
      // 标成 RUNNING
      await this.prisma.workflowRun.update({
        where: { id: runId },
        data: { status: 'RUNNING', startedAt },
      });

      // 执行图，得到每个节点的结果
      const executed = await executeGraph(graph, input, {
        getApiKey: (provider) => this.credentials.getPlainApiKey(userId, provider as 'deepseek'), // 取出当前空间的明文 Key
        complete: (payload) => callDeepSeekChat(payload), // 按节点开关调用模型，返回最终回答和思维链
      });
      const finishedAt = new Date();
      const status = executed.ok ? 'SUCCEEDED' : 'FAILED';

      // 写下每个节点的结果
      await this.prisma.$transaction(async (tx) => {
        // 标成 RUNNING
        await tx.workflowRun.update({
          where: { id: runId },
          data: {
            status,
            error: executed.error,
            finishedAt,
          },
        });

        if (executed.nodes.length > 0) {
          // 写下每个节点的结果
          await tx.nodeRun.createMany({
            data: executed.nodes.map((node) => ({
              runId,
              nodeId: node.nodeId,
              nodeType: node.nodeType,
              status: node.status,
              inputJson: node.input as Prisma.InputJsonValue,
              outputJson: node.output === null ? undefined : (node.output as Prisma.InputJsonValue),
              error: node.error,
              startedAt,
              finishedAt,
            })),
          });
        }
      });
    } catch {
      // 执行器或写库意外失败时，也要把这次运行标成 FAILED，避免一直停在 RUNNING
      await this.prisma.workflowRun.update({
        where: { id: runId },
        data: {
          status: 'FAILED',
          error: '运行失败',
          finishedAt: new Date(),
        },
      });
    }
  }

  /** 把运行记录收成接口返回的形状 */
  private toRunResponse(
    run: {
      id: string;
      appId: string;
      status: string;
      error: string | null;
      createdAt: Date;
      workflowVersionId: string | null; // 发布版本的 id；草稿试运行为空
      workflowVersion: { version: number } | null; // 页面显示用的版本号
    },
    nodeRuns: Array<{
      nodeId: string;
      nodeType: string;
      status: string;
      inputJson: unknown;
      outputJson: unknown;
      error: string | null;
    }>,
    graph: Graph,
  ) {
    const endNode = graph.nodes.find((node) => node.type === 'end');
    const endRun = endNode ? nodeRuns.find((node) => node.nodeId === endNode.id) : undefined;

    return {
      id: run.id,
      appId: run.appId,
      status: run.status,
      source: run.workflowVersionId === null ? 'draft' : 'published', // 区分试运行和正式运行
      workflowVersionId: run.workflowVersionId,
      version: run.workflowVersion?.version ?? null, // 这次运行对应的发布版本号
      output:
        run.status === 'SUCCEEDED' ? ((endRun?.outputJson as JsonObject | undefined) ?? {}) : null,
      error: run.error,
      createdAt: run.createdAt.toISOString(),
      nodes: nodeRuns.map((node) => ({
        nodeId: node.nodeId,
        nodeType: node.nodeType,
        status: node.status,
        input: (node.inputJson as JsonObject | null) ?? {},
        output: (node.outputJson as JsonObject | null) ?? null,
        error: node.error,
      })),
    };
  }

  /** 将草稿转换为响应格式 */
  private toDraftResponse(draft: {
    appId: string;
    graphJson: unknown;
    revision: number;
    updatedAt: Date;
  }) {
    const graph: Graph = graphSchema.parse(draft.graphJson);

    return {
      appId: draft.appId,
      revision: draft.revision,
      updatedAt: draft.updatedAt.toISOString(),
      graph,
    };
  }

  /** 将应用转换为响应格式 */
  private toResponse(app: {
    id: string;
    name: string;
    description: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: app.id,
      name: app.name,
      description: app.description,
      status: app.status,
      createdAt: app.createdAt.toISOString(),
      updatedAt: app.updatedAt.toISOString(),
    };
  }

  /** 将版本转换为响应格式 */
  private toVersionResponse(version: {
    id: string;
    appId: string;
    version: number;
    graphJson: unknown;
    createdAt: Date;
  }) {
    return {
      id: version.id,
      appId: version.appId,
      version: version.version,
      graph: graphSchema.parse(version.graphJson),
      createdAt: version.createdAt.toISOString(),
    };
  }
}
