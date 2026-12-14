import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  /** 登录 */
  async login(email: string, password: string) {
    this.assertCredentials(email, password);

    const user = await this.prisma.user.findUnique({
      where: { email: email.trim() },
    });

    if (!user || user.deletedAt || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('账号或密码错误');
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('账号或密码错误');
    }

    const accessToken = this.jwt.sign({
      sub: user.id,
      email: user.email,
    });

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    }); // 更新最后登录时间

    return {
      accessToken: accessToken,
      user: { email: user.email },
    };
  }

  /** 注册 */
  async register(email: string, password: string) {
    this.assertCredentials(email, password);

    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          passwordHash: await bcrypt.hash(password, 10),
        },
      });
      return {
        id: user.id,
        email: user.email,
        createdAt: user.createdAt.toISOString(),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('该邮箱已被注册');
      }
      throw error;
    }
  }

  /** 获取当前用户信息 */
  async me(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
        deletedAt: null,
        status: 'ACTIVE',
      },
    });
  
    if (!user) {
      throw new UnauthorizedException('未登录或令牌无效');
    }
  
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      status: user.status,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt.toISOString(),
    };
  }

  /** 退出登录 */
  logout(email: string) {
    if (!email?.trim()) {
      throw new BadRequestException('email 不能为空');
    }
    return {
      message: `退出登录成功：${email}`,
    };
  }

  /**
   * 缺字段 / 空字符串 → 抛 BadRequestException
   * Nest 会把它变成 HTTP 400，body 大致为 { statusCode, message, error }
   */
  private assertCredentials(email: string, password: string) {
    if (!email?.trim()) {
      throw new BadRequestException('email 不能为空');
    }
    if (!password?.trim()) {
      throw new BadRequestException('password 不能为空');
    }

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    if (!emailOk) {
      throw new BadRequestException('email 格式不正确');
    }

    if (password.trim().length < 8) {
      throw new BadRequestException('password 至少 8 位');
    }
  }
}
