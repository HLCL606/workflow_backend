import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // 解析 Cookie（refresh 存在 HttpOnly Cookie 里）
  app.use(cookieParser());

  // 以后前端跨域带 Cookie 时需要 credentials；学习本机可先 origin: true
  app.enableCors({
    origin: true,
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
