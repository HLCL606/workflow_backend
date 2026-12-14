import { Injectable } from '@nestjs/common';
import type { User } from './generated/prisma/client.js';
import { PrismaService } from './prisma/prisma.service.js';

@Injectable()
export class AppService {
  constructor(private readonly prisma: PrismaService) {}

  getHello(): string {
    return 'Hello World!';
  }

  /** 2.2 练习：确保有一条演示用户，再用 PrismaService 查出来 */
  async getFirstUser(): Promise<User | null> {
    await this.prisma.user.upsert({
      where: { email: 'demo@example.com' },
      update: {},
      create: {
        email: 'demo@example.com',
        displayName: 'Demo',
        passwordHash: 'dev-only-not-a-real-hash:demo',
      },
    });

    return this.prisma.user.findFirst({
      orderBy: { id: 'asc' },
    });
  }
}
