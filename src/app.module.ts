import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { RedisThrottlerStorage } from './redis/redis-throttler.storage.js';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }), // 全局配置
    PrismaModule, // 数据库
    AuthModule, // 认证
    RedisModule, // Redis
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisThrottlerStorage], // 注入 RedisThrottlerStorage
      useFactory: (storage: RedisThrottlerStorage) => ({
        // 使用 RedisThrottlerStorage
        throttlers: [
          {
            name: 'default', // 限流器名称
            ttl: 60_000, // 时间窗：60 秒（毫秒）
            limit: 10, // 学习先用 10，方便点出 429；企业全局常 100
          },
        ],
        storage, // 存储
      }),
    }),
  ],
  controllers: [AppController], // 控制器
  providers: [
    AppService, // 应用服务
    { provide: APP_GUARD, useClass: ThrottlerGuard }, // 全局守卫
  ],
})
export class AppModule {}
