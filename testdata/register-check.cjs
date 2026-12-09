require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');
const request = require('supertest');
const { AppModule } = require('../dist/app.module.js');

(async () => {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
  const server = app.getHttpServer();

  // 用时间戳当后缀，脚本可以反复跑，不会撞上上一次留下的用户
  const name = `alice_${Date.now()}`;

  const cases = [
    ['正常注册', { username: name, password: 'secret123' }],
    ['重复注册', { username: name, password: 'secret123' }],
    ['密码太短', { username: `${name}_b`, password: '123' }],
    ['多余字段', { username: `${name}_c`, password: 'secret123', role: 'admin' }],
    ['空用户名', { username: '', password: 'secret123' }],
  ];

  for (const [name, body] of cases) {
    const res = await request(server).post('/api/auth/register').send(body);
    console.log(`${name} -> ${res.status} ${JSON.stringify(res.body)}`);
  }

  await app.close();
})();
