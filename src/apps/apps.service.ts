/**
 * 应用、草稿、发布和运行的业务逻辑。AppsController 收到请求后调用这里的方法。
 * 阅读运行链路时，重点看 createRun、createPublishedRun、finishRun、getRun、toRunResponse。
 *
 * 数据库里有两类运行记录：
 * - WorkflowRun：一次完整的工作流运行，记录整次运行是等待、运行中、成功还是失败。
 * - NodeRun：这次运行中的某一个节点，记录该节点的输入、输出、状态和错误。
 */
import { Injectable, Logger } from '@nestjs/common';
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
import { RunProgressWriter } from './run-progress-writer.js';

/** 把后台运行中捕获的错误整理成日志文字。Prisma 错误可能带有写入的数据，所以只记录错误类型和错误码 */
function describeRunError(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return `${error.name} (${error.code})`; // 例如 P2025 表示要更新的记录不存在
  }
  if (error instanceof Prisma.PrismaClientValidationError) {
    return error.name;
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    return error.name;
  }
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}

@Injectable()
export class AppsService {
  private readonly logger = new Logger(AppsService.name); // 日志会带上 AppsService，方便定位是哪个服务出错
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

  /**
   * 用户在画布上试运行时，由 AppsController.createRun 调用。
   * userId：当前登录用户的 id。appId：要运行的应用 id。
   * input：用户在试运行面板填写的内容，例如 { name: "阿良" }；没传时使用空对象 {}。
   * 返回：刚创建的 PENDING 运行记录。浏览器从中取出 id，再查询后续进度。
   */
  async createRun(userId: string, appId: string, input: JsonObject = {}) {
    // 检查当前用户能否访问这个应用；没有权限会抛出错误，后面的代码不会执行
    await this.assertAppAccess(userId, appId);

    // 读取这个应用当前保存的草稿；where 指定查询条件
    const draft = await this.prisma.workflowDraft.findUnique({
      where: { appId },
    });

    if (!draft) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用草稿不存在');
    }

    // 检查草稿 JSON 的字段格式，例如每个节点是否有 id、type、position
    const graph: Graph = graphSchema.parse(draft.graphJson);
    // 再检查这张图能否运行，例如是否缺少开始节点、是否存在环
    const check = checkRunnableGraph(graph);
    if (!check.ok) {
      throw new AppException(400, ErrorCode.GRAPH_NOT_RUNNABLE, check.message);
    }

    // 先落库。这时还没有节点日志，status 是 PENDING
    const run = await this.prisma.workflowRun.create({
      data: {
        appId,
        triggeredBy: userId, // 发起运行的用户
        status: 'PENDING', // 已创建，后台还没开始执行
        graphJson: graph as Prisma.InputJsonValue, // 保存此刻的画布副本；之后修改草稿不影响这次运行
      },
    });

    // 启动后台执行，但这里没有 await，所以不会等整个工作流跑完才响应浏览器。
    // void 表示调用方不使用这个 Promise 的结果；它不会取消后台执行。
    // catch 接住后台意外抛出的错误，避免 Node 出现未处理的 Promise 错误。
    void this.finishRun(run.id, userId, graph, input).catch(() => undefined);

    // 第二个参数 [] 表示此时还没有节点记录。草稿试运行没有关联发布版本。
    return this.toRunResponse({ ...run, workflowVersion: null }, [], graph);
  }

  /**
   * 用户在访问入口运行应用时，由 AppsController.createPublishedRun 调用。
   * 三个参数和 createRun 相同；区别是这里读取当前发布版本，而不是草稿。
   * 创建运行记录后，同样交给 finishRun 在后台执行。
   */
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

  /**
   * 浏览器轮询进度、打开运行详情或刷新页面时，由 AppsController.getRun 调用。
   * userId：当前登录用户；appId：应用 id；runId：要查询的那一次运行 id。
   * 返回整次运行的状态，以及目前已经保存的各个节点记录。
   */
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

    // 使用这次运行启动时保存的画布，找到当时的结束节点
    const graph: Graph = graphSchema.parse(run.graphJson);
    return this.toRunResponse(run, run.nodeRuns, graph);
  }

  /**
   * 用户启动试运行或运行已发布版本后，接口先返回运行 id，再由这里在后台执行。
   * runId：这次运行记录的 id。userId：启动运行的用户 id，用来取模型密钥。
   * graph：启动时保存下来的画布。input：用户这次填写的运行输入。
   */
  private async finishRun(runId: string, userId: string, graph: Graph, input: JsonObject) {
    const startedAt = new Date();
    // 每次运行单独创建一个写入器，不同运行之间的进度和定时器互不影响
    const progressWriter = new RunProgressWriter(this.prisma, runId);

    try {
      // 标成 RUNNING
      await this.prisma.workflowRun.update({
        where: { id: runId },
        data: { status: 'RUNNING', startedAt },
      });

      // 把画布、用户输入和下面三个函数交给执行器。执行器本身不直接操作数据库。
      // 这里要 await：等整张图执行成功或某个节点失败后，才继续更新整次运行的状态。
      const executed = await executeGraph(graph, input, {
        // 执行到 LLM 节点时，执行器传入该节点配置的供应商，例如 "deepseek"。
        // CredentialsService 读取加密保存的 Key，解密后只返回给后端执行器。
        getApiKey: (provider) => this.credentials.getPlainApiKey(userId, provider as 'deepseek'),
        // payload 是执行器准备好的模型参数：Key、模型名、替换变量后的提示词、思考开关和进度回调。
        complete: (payload) => callDeepSeekChat(payload),
        // 执行器通知节点变化时会调用这个函数；event 是那个节点当前的状态和内容
        onNodeEvent: (event) => progressWriter.handle(event),
      });
      await progressWriter.finish(); // 确认节点进度都已写完，再结束整次运行
      const finishedAt = new Date();
      // executed 是 executeGraph 返回的整张图执行结果；ok 为 false 表示有节点执行失败
      const status = executed.ok ? 'SUCCEEDED' : 'FAILED';

      // 节点进度已经在运行过程中写进 NodeRun。这里只收口整次运行
      await this.prisma.workflowRun.update({
        where: { id: runId },
        data: {
          status,
          error: executed.error,
          finishedAt,
        },
      });
    } catch (caught) {
      // 服务端日志记录真实原因，页面上只显示通用的失败提示
      this.logger.error(`工作流运行 ${runId} 意外失败：${describeRunError(caught)}`);

      try {
        await progressWriter.abort(); // 把还在运行的节点标成失败，并保留已生成的内容
      } catch (cleanupError) {
        this.logger.error(`工作流运行 ${runId} 收尾节点失败：${describeRunError(cleanupError)}`);
      }

      try {
        // 执行器或写库意外失败时，也要把这次运行标成 FAILED，避免一直停在 RUNNING
        await this.prisma.workflowRun.update({
          where: { id: runId },
          data: {
            status: 'FAILED',
            error: '运行失败',
            finishedAt: new Date(),
          },
        });
      } catch (updateError) {
        this.logger.error(`工作流运行 ${runId} 标记失败时出错：${describeRunError(updateError)}`);
      }
    }
  }

  /**
   * 把数据库记录整理成发给浏览器的数据。创建运行和查询运行都会调用它。
   * run：WorkflowRun 整次运行记录。nodeRuns：这次运行的 NodeRun 节点记录。
   * graph：这次运行启动时保存的画布。
   */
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
    // find 返回第一个符合条件的元素；先找画布上的结束节点，再找它对应的运行记录
    const endNode = graph.nodes.find((node) => node.type === 'end');
    const endRun = endNode ? nodeRuns.find((node) => node.nodeId === endNode.id) : undefined;

    return {
      id: run.id,
      appId: run.appId,
      status: run.status,
      source: run.workflowVersionId === null ? 'draft' : 'published', // 区分试运行和正式运行
      workflowVersionId: run.workflowVersionId,
      version: run.workflowVersion?.version ?? null, // 这次运行对应的发布版本号
      // 整次运行的总输出只在成功后提供，内容取自结束节点。
      // 运行中这里是 null；浏览器仍可从下面的 nodes 读取各个节点已经生成的内容。
      output:
        run.status === 'SUCCEEDED' ? ((endRun?.outputJson as JsonObject | undefined) ?? {}) : null,
      error: run.error,
      createdAt: run.createdAt.toISOString(),
      // map 把每条数据库节点记录转换成浏览器使用的字段名，例如 inputJson → input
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
