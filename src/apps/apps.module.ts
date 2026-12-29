import { Module } from '@nestjs/common';
import { AppsController } from './apps.controller.js';
import { AppsService } from './apps.service.js';
import { CredentialsModule } from '../credentials/credentials.module.js';

@Module({
  imports: [CredentialsModule], // 运行 LLM 时要取当前空间的 Key
  controllers: [AppsController],
  providers: [AppsService],
})
export class AppsModule {}
