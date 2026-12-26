import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';
import { defaultGraph } from './default-graph.js';
import { graphSchema, type Graph } from './graph.schemas.js';
import { checkRunnableGraph } from './graph-validator.js';
import { Prisma } from '../generated/prisma/client.js';
import type {
  CreateAppInput,
  CreateRunInput,
  SaveDraftInput,
  UpdateAppInput,
} from './apps.schemas.js';
import { executeGraph, type JsonObject } from './graph-executor.js';

@Injectable()
export class AppsService {
  constructor(private readonly prisma: PrismaService) {}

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
    await this.assertAppAccess(userId, appId);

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

  /** 创建一次运行：先校验草稿图，再同步执行节点 */
  async createRun(userId: string, appId: string, input: JsonObject = {}) {
    await this.assertAppAccess(userId, appId); //断言用户有访问应用的权限

    const draft = await this.prisma.workflowDraft.findUnique({
      where: { appId },
    }); //获取应用草稿

    if (!draft) {
      throw new AppException(404, ErrorCode.APP_NOT_FOUND, '应用草稿不存在');
    }

    const graph: Graph = graphSchema.parse(draft.graphJson); //将草稿图转换为 Graph 类型
    const check = checkRunnableGraph(graph); //校验草稿图是否可运行
    if (!check.ok) {
      throw new AppException(400, ErrorCode.GRAPH_NOT_RUNNABLE, check.message);
    }

    const startedAt = new Date(); //开始时间
    const executed = executeGraph(graph, input); //执行图
    const status = executed.ok ? 'SUCCEEDED' : 'FAILED';
    const output = executed.output; //输出
    const error = executed.error; //错误
    const nodeResults = executed.nodes; //节点执行结果
    const finishedAt = new Date(); //结束时间

    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workflowRun.create({
        data: {
          appId,
          triggeredBy: userId,
          status,
          graphJson: graph as Prisma.InputJsonValue,
          error,
          startedAt,
          finishedAt,
        },
      });

      if (nodeResults.length > 0) {
        await tx.nodeRun.createMany({
          data: nodeResults.map((node) => ({
            runId: created.id,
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

      return created;
    });
    return {
      id: run.id,
      appId: run.appId,
      status: run.status,
      output,
      error: run.error,
      createdAt: run.createdAt.toISOString(),
      nodes: nodeResults.map((node) => ({
        nodeId: node.nodeId,
        nodeType: node.nodeType,
        status: node.status,
        input: node.input,
        output: node.output,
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
}
