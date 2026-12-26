import { Body, Controller, Delete, Get, Param, Patch, Post, Req, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppsService } from './apps.service.js';
import {
  appIdSchema,
  createAppSchema,
  createRunSchema,
  saveDraftSchema,
  updateAppSchema,
  type AppId,
  type CreateAppInput,
  type CreateRunInput,
  type SaveDraftInput,
  type UpdateAppInput,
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

  @Post(':id/runs')
  @ApiOperation({ summary: '运行应用草稿' })
  createRun(
    @Req() req: { user: { userId: string } },
    @Param('id', { schema: appIdSchema }) id: AppId,
    @Body({ schema: createRunSchema }) body: CreateRunInput,
  ) {
    return this.apps.createRun(req.user.userId, id, body.input);
  }
}
