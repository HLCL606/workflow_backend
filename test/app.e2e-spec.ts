import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect({ code: 0, message: 'ok', data: 'Hello World!' });
  });

  it('/demo/first-user (GET)', () => {
    return request(app.getHttpServer()).get('/demo/first-user').expect(404);
  });

  it('/demo/redis (GET)', () => {
    return request(app.getHttpServer()).get('/demo/redis').expect(404);
  });

  it('/demo/redis (POST)', () => {
    return request(app.getHttpServer())
      .post('/demo/redis')
      .send({ value: 'x' })
      .expect(404);
  });

  afterEach(async () => {
    await app.close();
  });
});
