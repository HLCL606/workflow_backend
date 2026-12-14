import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from './public.decorator';

/**
 * 路由守卫：在请求到达 controller 之前先跑一遍，检查 Authorization 头里的 JWT。
 *
 * 用法：在需要登录的路由上挂 @UseGuards(JwtAuthGuard)。
 * 验签通过就放行，失败抛 401，请求根本进不到 controller。
 *
 * 它只管"这张票是不是我们发的、有没有过期"，不管"这个用户有没有权限做这件事"。
 * 后者是角色/权限守卫的活，别把两件事塞进一个类。
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  // JwtService 来自 AuthModule 里那个 JwtModule。
  // 注册时开了 global: true，所以任何模块都能直接注入，不用再 import JwtModule。
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    // ExecutionContext 是 Nest 对"这次执行"的抽象，HTTP / WebSocket / gRPC 都能进来，
    // switchToHttp() 才是取出这几种里属于 HTTP 的 req 和 res
    const request = context.switchToHttp().getRequest();
    const token = this.extractTokenFromHeader(request);
    // 压根没带 token，直接拒绝，不用进 try
    if (!token) {
      throw new UnauthorizedException();
    }
    try {
      // verifyAsync 会验签名 + 检查 exp 过期时间，被篡改或过期都会抛错
      const payload = await this.jwtService.verifyAsync(token);
      // 把解出来的 payload 挂到 request 上，controller 里用 @Req() 就能拿到
      request['user'] = payload;
    } catch {
      // 这里不再区分"签名错"和"过期"，统一 401。
      // 分开告诉前端等于免费送信息，前端靠 401 就够判断"要重新登录了"
      throw new UnauthorizedException();
    }
    // 只有走到这里才真正放行
    return true;
  }

  // Authorization 头的格式固定是 "Bearer eyJhbGci..."，按空格切成两段
  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    // 前缀不是 Bearer（比如 Basic xxx）就当没带 token
    return type === 'Bearer' ? token : undefined;
  }
}
