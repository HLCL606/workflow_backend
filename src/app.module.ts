import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { RedisThrottlerStorage } from './redis/redis-throttler.storage.js';
import { TransformInterceptor } from './common/interceptors/transform.interceptor.js';
import { FilesModule } from './files/files.module.js';
import { HttpErrorFilter } from './common/filters/http-error.filter.js';
import { envSchema } from './config/env.schema.js'; // 环境变量校验
import { AppsModule } from './apps/apps.module.js';
import { CredentialsModule } from './credentials/credentials.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }), // 全局配置
    PrismaModule, // 数据库
    AuthModule, // 认证
    RedisModule, // Redis
    FilesModule, // 文件
    AppsModule, // 应用
    CredentialsModule, // 模型凭证
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisThrottlerStorage], // 注入 RedisThrottlerStorage
      useFactory: (storage: RedisThrottlerStorage) => ({
        // 使用 RedisThrottlerStorage
        throttlers: [
          {
            name: 'default', // 限流器名称
            ttl: 60_000, // 时间窗：60 秒（毫秒）
            limit: 100, // 业务接口全局限流；登录/注册仍用更严的 @Throttle
          },
        ],
        storage, // 存储
      }),
    }),
  ],
  controllers: [AppController], // 控制器
  providers: [
    AppService, // 应用服务 APP_PROVIDER：只管提供服务，只管提供服务
    { provide: APP_GUARD, useClass: ThrottlerGuard }, // 全局守卫 APP_GUARD：只管限流，只管拦截请求
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor }, // 全局拦截器 APP_INTERCEPTOR：只管成功，只管拦截成功响应
    { provide: APP_FILTER, useClass: HttpErrorFilter }, // 全局过滤器 APP_FILTER：只管失败
  ],
})
export class AppModule {}
