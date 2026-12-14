import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** 贴在路由或整个 Controller 上：跳过全局 JWT Guard */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
