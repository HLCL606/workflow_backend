import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis; // 给别的 Service 用的客户端

  constructor() {
    const url = process.env.REDIS_URL;
    // 如果 REDIS_URL 没有设置，则抛出错误
    if (!url) {
      throw new Error('REDIS_URL is not set');
    }
    this.client = new Redis(url); // 连接 Redis
  }

  /** 给别的 Service 用的客户端 */
  getClient() {
    return this.client;
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
