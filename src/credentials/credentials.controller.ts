import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CredentialsService } from './credentials.service.js';
import {
  providerSchema,
  saveCredentialSchema,
  type ProviderName,
  type SaveCredentialInput,
} from './credentials.schemas.js';

@ApiTags('模型凭证')
@ApiBearerAuth()
@Controller('workspaces/current/credentials')
export class CredentialsController {
  constructor(private readonly credentials: CredentialsService) {}

  @Get()
  @ApiOperation({ summary: '当前空间的模型供应商配置' })
  list(@Req() req: { user: { userId: string } }) {
    return this.credentials.list(req.user.userId);
  }

  @Put(':provider')
  @ApiOperation({ summary: '保存或覆盖某一家模型供应商的 Key' })
  save(
    @Req() req: { user: { userId: string } },
    @Param('provider', { schema: providerSchema }) provider: ProviderName,
    @Body({ schema: saveCredentialSchema }) body: SaveCredentialInput,
  ) {
    return this.credentials.save(req.user.userId, provider, body);
  }
}
