import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { StandardSchemaValidationPipe, BadRequestException } from '@nestjs/common';
import { ErrorCode } from './common/errors/error-code.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // 解析 Cookie（refresh 存在 HttpOnly Cookie 里）
  app.use(cookieParser());

  // 全局管道
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      //标准模式校验管道，用于校验请求体
      exceptionFactory: (issues) => {
        //exceptionFactory：异常工厂函数，用于创建异常实例
        //issues：校验问题
        const fields = issues.map((issue) => {
          const field = issue.path?.length
            ? issue.path
                .map((segment) =>
                  typeof segment === 'object' && segment !== null && 'key' in segment
                    ? String(segment.key)
                    : String(segment),
                )
                .join('.')
            : '';
          //field：校验字段
          return {
            field, //field：校验字段
            errorCode: fieldErrorCode(field), //errorCode：错误码
            message: issue.message, //message：错误消息
          };
        });

        return new BadRequestException({
          message: '请求参数有误', //message：错误消息
          errorCode: ErrorCode.VALIDATION_FAILED, //errorCode：错误码
          fields, //fields：校验字段
        });
      },
    }),
  );

  // 以后前端跨域带 Cookie 时需要 credentials；
  //origin: true：任何网站都能带着用户 Cookie 来调你的接口。
  //origin: 'http://localhost:3000'：只允许这个前端网站带着用户 Cookie 来调你的接口。
  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
    credentials: true,
  });

  // 开发环境才挂文档：生产环境别把接口清单公开出去
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('workflow-server 学习项目')
      .setDescription('HTTP / 认证练习接口（OpenAPI 说明书）')
      .setVersion('0.1')
      .addBearerAuth() // Swagger 右上角可填 token；需在 DocumentBuilder 里 addBearerAuth（见下）
      .build();

    // 用工厂函数：第一次访问文档时才生成，启动更快
    const documentFactory = () => SwaggerModule.createDocument(app, config);
    // UI: /docs   JSON: /docs-json（Apifox 导入用这个）
    SwaggerModule.setup('docs', app, documentFactory);
  }

  await app.listen(process.env.PORT ?? 3001);
}
await bootstrap();

// 返回校验字段的错误码
function fieldErrorCode(field: string): string {
  //如果字段是 email，则返回 AUTH_EMAIL_INVALID
  if (field === 'email') return ErrorCode.AUTH_EMAIL_INVALID;
  //如果字段是 password，则返回 AUTH_PASSWORD_INVALID
  if (field === 'password') return ErrorCode.AUTH_PASSWORD_INVALID;
  //如果字段是 contentType 或 key，则返回 FILE_CONTENT_TYPE_INVALID
  if (field === 'contentType' || field === 'key') return ErrorCode.FILE_CONTENT_TYPE_INVALID;
  //如果字段是其他，则返回 VALIDATION_FAILED
  return ErrorCode.VALIDATION_FAILED;
}
