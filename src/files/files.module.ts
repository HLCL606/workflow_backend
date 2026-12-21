import { Module } from '@nestjs/common';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';

@Module({
  controllers: [FilesController], // 控制器
  providers: [FilesService], // 提供者
  exports: [FilesService], // 让 FilesController 能注入它来签读链接
})
export class FilesModule {}
