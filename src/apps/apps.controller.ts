import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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

  @Post(':id/runs')
  @ApiOperation({ summary: '运行应用草稿' })
  createRun(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Body({ schema: createRunSchema }) body: CreateRunInput,
  ) {
    return this.apps.createRun(req.user.userId, id, body.input);
  }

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

  @Get(':id/runs/:runId')
  @ApiOperation({ summary: '查询某一次运行' })
  getRun(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Param('runId', { schema: runIdSchema }) runId: RunId,
  ) {
    return this.apps.getRun(req.user.userId, id, runId);
  }
}
