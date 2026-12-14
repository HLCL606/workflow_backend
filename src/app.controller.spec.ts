import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaService } from './prisma/prisma.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              upsert: vi.fn().mockResolvedValue(undefined),
              findFirst: vi.fn().mockResolvedValue({
                id: 1,
                email: 'demo@example.com',
                name: 'Demo',
                createdAt: new Date('2026-01-01'),
              }),
            },
          },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('demo/first-user', () => {
    it('returns the first user from AppService', async () => {
      await expect(appController.getFirstUser()).resolves.toMatchObject({
        email: 'demo@example.com',
        name: 'Demo',
      });
    });
  });
});
