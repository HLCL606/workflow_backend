import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL 不能为空'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET 至少 32 个字符'),
  REDIS_URL: z.string().trim().min(1, 'REDIS_URL 不能为空'),
  CORS_ORIGIN: z.string().trim().min(1, 'CORS_ORIGIN 不能为空').default('http://localhost:3000'),
  OSS_REGION: z.string().trim().min(1, 'OSS_REGION 不能为空'),
  OSS_BUCKET: z.string().trim().min(1, 'OSS_BUCKET 不能为空'),
  OSS_ENDPOINT: z.string().trim().min(1, 'OSS_ENDPOINT 不能为空'),
  OSS_ACCESS_KEY_ID: z.string().trim().min(1, 'OSS_ACCESS_KEY_ID 不能为空'),
  OSS_ACCESS_KEY_SECRET: z.string().trim().min(1, 'OSS_ACCESS_KEY_SECRET 不能为空'),
});

export type Env = z.infer<typeof envSchema>;
