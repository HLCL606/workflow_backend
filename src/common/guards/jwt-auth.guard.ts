import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { AppException } from '../errors/app.exception.js';
import { ErrorCode } from '../errors/error-code.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const auth = request.headers.authorization;

    if (!auth?.startsWith('Bearer ')) {
      throw new AppException(401, ErrorCode.AUTH_UNAUTHORIZED, '未登录或令牌无效');
    }

    const token = auth.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppException(401, ErrorCode.AUTH_UNAUTHORIZED, '未登录或令牌无效');
    }

    try {
      const payload = this.jwt.verify<{ sub: string; email?: string }>(token);
      (request as Request & { user?: { userId: string; email?: string } }).user = {
        userId: payload.sub,
        email: payload.email,
      };
      return true;
    } catch {
      throw new AppException(401, ErrorCode.AUTH_UNAUTHORIZED, '未登录或令牌无效');
    }
  }
}
