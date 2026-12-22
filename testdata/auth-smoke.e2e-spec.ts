import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

// 临时验证脚本：确认重建后的库能跑通 注册 -> 登录 -> 带 token 取当前用户
describe('auth smoke (rebuilt db)', () => {
  let app: INestApplication;
  const email = `smoke_${Date.now()}@example.com`;
  const password = 'Passw0rd!2026';

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    // 不自动删库里的测试用户行：删不删由你自己决定
    await app.close();
  });

  it('register -> login -> me', async () => {
    const server = app.getHttpServer();

    const reg = await request(server).post('/auth/register').send({ email, password });
    console.log('register:', reg.status, JSON.stringify(reg.body));

    const login = await request(server).post('/auth/login').send({ email, password });
    console.log('login:', login.status, JSON.stringify(login.body));

    const token =
      login.body?.data?.accessToken ??
      login.body?.accessToken ??
      login.body?.access_token ??
      login.body?.token ??
      null;
    console.log('token:', token ? `${String(token).slice(0, 20)}...` : '(none)');

    const me = await request(server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${token ?? ''}`);
    console.log('me:', me.status, JSON.stringify(me.body));

    expect([200, 201]).toContain(reg.status);
    expect(login.status).toBeLessThan(300);
    expect(token).toBeTruthy();
    expect(me.status).toBe(200);
  });
});
