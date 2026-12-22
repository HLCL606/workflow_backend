import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { FilesService } from './files.service.js';
import { AvatarUploadTicketResponseDto } from './dto/avatar-upload-ticket-response.dto.js';
import { ConfirmAvatarDto } from './dto/confirm-avatar.dto.js';
import { ConfirmAvatarResponseDto } from './dto/confirm-avatar-response.dto.js';
import {
  avatarUploadTicketSchema,
  confirmAvatarSchema,
  type AvatarUploadTicketInput,
  type ConfirmAvatarInput,
} from './files.schemas.js';

@ApiTags('文件')
@ApiBearerAuth()
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('avatar-upload-ticket')
  @HttpCode(200)
  @ApiOperation({ summary: '获取头像直传 OSS 的 Post Policy 票' })
  @ApiOkResponse({ type: AvatarUploadTicketResponseDto })
  @ApiUnauthorizedResponse({ description: '未登录或令牌无效' })
  createAvatarUploadTicket(
    @Req() req: { user: { userId: string } },
    @Body({ schema: avatarUploadTicketSchema }) body: AvatarUploadTicketInput,
  ): AvatarUploadTicketResponseDto {
    return this.files.createAvatarUploadTicket(req.user.userId, body?.contentType ?? '');
  }

  @Post('avatar')
  @HttpCode(200)
  @ApiOperation({ summary: '确认头像已上传到 OSS，并更新当前用户' })
  @ApiOkResponse({ type: ConfirmAvatarResponseDto })
  @ApiUnauthorizedResponse({ description: '未登录或令牌无效' })
  confirmAvatar(
    @Req() req: { user: { userId: string } },
    @Body({ schema: confirmAvatarSchema }) body: ConfirmAvatarInput,
  ): Promise<ConfirmAvatarResponseDto> {
    return this.files.confirmAvatar(req.user.userId, body?.key ?? '');
  }
}
