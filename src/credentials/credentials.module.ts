import { Module } from '@nestjs/common';
import { CredentialsController } from './credentials.controller.js';
import { CredentialsService } from './credentials.service.js';
import { ModelProvidersController } from './model-providers.controller.js';

@Module({
  controllers: [CredentialsController, ModelProvidersController],
  providers: [CredentialsService],
  exports: [CredentialsService], // 运行工作流时，AppsModule 要注入它来取 Key
})
export class CredentialsModule {}
