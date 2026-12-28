import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { providerCatalog } from './provider-catalog.js';

@ApiTags('模型供应商')
@ApiBearerAuth()
@Controller('model-providers')
export class ModelProvidersController {
  @Get()
  @ApiOperation({ summary: '后端支持的模型供应商目录' })
  list() {
    return providerCatalog;
  }
}
