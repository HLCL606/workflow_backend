import { Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { RedisService } from './redis.service.js';

@Injectable()
/** 限流存储 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  //告诉 throttler：用这个类计数，而不是内存

  constructor(private readonly redis: RedisService) {}
  /** 计数 */

  async increment(
    //guard 每来一次请求就调一次
    key: string, // 请求的 key
    ttl: number, // 过期时间
    limit: number, // 限制次数
    _blockDuration: number, // 阻塞时间
    throttlerName: string, // 限流器名称
  ) {
    const redisKey = `throttle:${throttlerName}:${key}`; // 限流器名称:请求的 key
    const client = this.redis.getClient(); // 获取 Redis 客户端
    const totalHits = await client.incr(redisKey); // 增加请求次数
    if (totalHits === 1) {
      // 如果第一次请求
      await client.pexpire(redisKey, ttl); // 设置过期时间
      // pexpire 是毫秒为单位的过期时间
    }
    const pttl = await client.pttl(redisKey); // 获取过期时间，单位是毫秒
    const timeToExpire = pttl > 0 ? Math.ceil(pttl / 1000) : 0; // 计算过期时间，单位是秒
    const isBlocked = totalHits > limit; // 是否阻塞，如果总请求次数大于限制次数，则阻塞
    return {
      totalHits, // 总请求次数
      timeToExpire, // 过期时间
      isBlocked, // 是否阻塞
      timeToBlockExpire: isBlocked ? timeToExpire : 0, // 阻塞时间，如果阻塞，则返回过期时间
    };
  }
}
