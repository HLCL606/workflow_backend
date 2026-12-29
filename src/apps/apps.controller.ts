/**
 * 工作流应用的 HTTP 入口。浏览器发来的请求先经过全局登录守卫，再进入这里对应的方法。
 * 这个文件只负责接收请求、取出参数，然后调用 AppsService；真正的运行逻辑在 apps.service.ts。
 *
 * 一次试运行的链路：
 * 1. POST /apps/:id/runs → createRun → AppsService.createRun，创建运行并立即返回运行 id。
 * 2. AppsService.finishRun → executeGraph，在后台逐个执行节点。
 * 3. LLM 节点 → callDeepSeekChat，接收 DeepSeek 的流式内容。
 * 4. 执行器 → RunProgressWriter，把节点状态和内容保存到数据库。
 * 5. GET /apps/:id/runs/:runId → getRun → AppsService.getRun，浏览器读取已保存的结果。
 */
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AppsService } from './apps.service.js';
import {
  appIdSchema,
  createAppSchema,
  createRunSchema,
  saveDraftSchema,
  updateAppSchema,
  runIdSchema,
  versionIdSchema,
  listRunsQuerySchema,
  type ListRunsQuery,
  type AppId,
  type CreateAppInput,
  type CreateRunInput,
  type RunId,
  type SaveDraftInput,
  type UpdateAppInput,
  type VersionId,
} from './apps.schemas.js';

@ApiTags('应用')
@ApiBearerAuth()
@Controller('apps')
export class AppsController {
  constructor(private readonly apps: AppsService) {}

  @Get()
  @ApiOperation({ summary: '当前用户的应用列表' })
  list(@Req() req: { user: { userId: string } }) {
    return this.apps.list(req.user.userId);
  }

  @Post()
  @ApiOperation({ summary: '创建应用' })
  create(
    @Req() req: { user: { userId: string } },
    @Body({ schema: createAppSchema }) body: CreateAppInput,
  ) {
    return this.apps.create(req.user.userId, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: '修改应用名称或描述' })
  update(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Body({ schema: updateAppSchema }) body: UpdateAppInput,
  ) {
    return this.apps.update(req.user.userId, id, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: '软删除应用' })
  remove(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
  ) {
    return this.apps.remove(req.user.userId, id);
  }

  @Get(':id/draft')
  @ApiOperation({ summary: '读取应用草稿' })
  getDraft(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
  ) {
    return this.apps.getDraft(req.user.userId, id);
  }

  @Put(':id/draft')
  @ApiOperation({ summary: '保存应用草稿' })
  saveDraft(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Body({ schema: saveDraftSchema }) body: SaveDraftInput,
  ) {
    return this.apps.saveDraft(req.user.userId, id, body);
  }

  @Post(':id/publish')
  @ApiOperation({ summary: '发布当前草稿' })
  publish(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
  ) {
    return this.apps.publish(req.user.userId, id);
  }

  @Get(':id/publish')
  @ApiOperation({ summary: '读取当前发布版本' })
  getPublished(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
  ) {
    return this.apps.getPublished(req.user.userId, id);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: '应用的发布历史' })
  listVersions(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
  ) {
    return this.apps.listVersions(req.user.userId, id);
  }

  @Get(':id/versions/:versionId')
  @ApiOperation({ summary: '读取某一版发布' })
  getVersion(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Param('versionId', { schema: versionIdSchema }) versionId: VersionId,
  ) {
    return this.apps.getVersion(req.user.userId, id, versionId);
  }

  // 画布编排页点击试运行时调用。运行的是服务器上已保存的草稿。
  // 请求示例：POST /apps/应用id/runs，请求体 { "input": { "name": "阿良" } }。
  // req：Nest 传入的当前请求；req.user.userId 是登录守卫验证 token 后放入的用户 id。
  // id：从网址 :id 取出的应用 id；appIdSchema 会检查它是不是合法的 uuid。
  // body：请求体；createRunSchema 检查并整理用户填写的输入。
  @Post(':id/runs')
  @ApiOperation({ summary: '运行应用草稿' })
  createRun(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Body({ schema: createRunSchema }) body: CreateRunInput,
  ) {
    // 把用户 id、应用 id、用户输入交给 AppsService。它返回的运行记录会作为本次 HTTP 响应发给浏览器。
    return this.apps.createRun(req.user.userId, id, body.input);
  }

  // 访问入口点击运行时调用。和试运行的区别是：这里运行当前已发布的版本。
  @Post(':id/published-runs')
  @ApiOperation({ summary: '运行当前发布版本' })
  createPublishedRun(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Body({ schema: createRunSchema }) body: CreateRunInput,
  ) {
    // 访问入口只运行当前发布版本，具体版本由后端决定
    return this.apps.createPublishedRun(req.user.userId, id, body.input);
  }

  @Get(':id/runs')
  @ApiOperation({ summary: '应用的运行记录列表' })
  listRuns(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Query({ schema: listRunsQuerySchema }) query: ListRunsQuery,
  ) {
    // 列表只返回摘要，节点输入输出留给详情接口
    return this.apps.listRuns(req.user.userId, id, query);
  }

  // 浏览器拿到运行 id 后，用这个接口查询运行进度和最终结果。
  // 这个查询只读取数据库，不会重新执行工作流。
  @Get(':id/runs/:runId')
  // 页面等待运行结果时会频繁查询；单独放宽这个只读接口，仍限制每分钟最多 600 次
  @Throttle({ default: { ttl: 60_000, limit: 600 } })
  @ApiOperation({ summary: '查询某一次运行' })
  getRun(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Param('runId', { schema: runIdSchema }) runId: RunId,
  ) {
    // id 是应用 id，runId 是网址中 :runId 对应的运行 id。AppsService 会检查用户权限以及两者是否匹配。
    return this.apps.getRun(req.user.userId, id, runId);
  }
}
