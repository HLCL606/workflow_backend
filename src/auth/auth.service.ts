import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { FilesService } from '../files/files.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly files: FilesService,
  ) {}

  /** 登录 */
  async login(email: string, password: string) {
    this.assertCredentials(email, password);

    const user = await this.prisma.user.findUnique({
      where: { email: email.trim() },
    });

    if (!user || user.deletedAt || user.status !== 'ACTIVE') {
      throw new AppException(401, ErrorCode.AUTH_INVALID_CREDENTIALS, '账号或密码错误');
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw new AppException(401, ErrorCode.AUTH_INVALID_CREDENTIALS, '账号或密码错误');
    }

    await this.ensurePersonalWorkspace(user.id); //确保用户有个人空间

    const tokens = await this.issueTokens(user); // 生成给前端的 accessToken 和 refreshToken
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    // 更新最后登录时间
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: { email: user.email },
    }; // 返回给前端的 accessToken 和 refreshToken 和 user
  }

  /** 注册 */
  async register(email: string, password: string) {
    this.assertCredentials(email, password);

    const passwordHash = await bcrypt.hash(password, 10);
    //先算哈希。哈希慢，放在事务外，避免占着数据库连接。

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        //开启事务。外层 try-catch 可以捕获事务内的异常，回滚事务。

        const created = await tx.user.create({
          //在事务里创建用户。这里必须用 tx，不能再用 this.prisma。
          data: {
            email,
            passwordHash,
          },
        });

        await tx.workspace.create({
          //创建个人空间，ownerId 指向刚注册的用户
          data: {
            name: '个人空间',
            ownerId: created.id,
            members: {
              //Prisma 嵌套写入。创建空间的同时，插入一条成员记录
              create: {
                userId: created.id,
                role: 'OWNER',
              },
            },
          },
        });
        return created;
      });
      //事务结束。用户创建成功，返回给前端。
      return {
        id: user.id,
        email: user.email,
        createdAt: user.createdAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(409, ErrorCode.AUTH_EMAIL_TAKEN, '该邮箱已被注册');
      }
      throw error;
    }
  }

  /** 刷新令牌（明文来自 HttpOnly Cookie） */
  async refresh(refreshToken: string | undefined) {
    if (!refreshToken?.trim()) {
      throw new AppException(401, ErrorCode.AUTH_REFRESH_INVALID, '未登录或 refresh 已失效');
    }

    const tokenHash = this.hashToken(refreshToken.trim());

    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !existing ||
      existing.revokedAt ||
      existing.expiresAt.getTime() < Date.now() ||
      existing.user.deletedAt ||
      existing.user.status !== 'ACTIVE'
    ) {
      throw new AppException(401, ErrorCode.AUTH_REFRESH_INVALID, 'refreshToken 无效或已过期');
    }

    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });

    const tokens = await this.issueTokens({
      id: existing.user.id,
      email: existing.user.email,
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: { email: existing.user.email },
    };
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
      throw new AppException(401, ErrorCode.AUTH_UNAUTHORIZED, '未登录或令牌无效');
    }

    return {
      id: user.id,
      avatarReadUrl: await this.files.getAvatarReadUrl(user.avatarKey), // 头像短时可读 URL
      email: user.email, // 邮箱
      displayName: user.displayName, // 显示名
      role: user.role, // 角色
      status: user.status, // 状态
      lastLoginAt: user.lastLoginAt, // 最后登录时间
      createdAt: user.createdAt.toISOString(), // 创建时间
    };
  }

  /** 退出登录（明文来自 Cookie；没有也当成功，防枚举） */
  async logout(refreshToken: string | undefined) {
    if (refreshToken?.trim()) {
      const tokenHash = this.hashToken(refreshToken.trim());
      const existing = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (existing && !existing.revokedAt) {
        await this.prisma.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: new Date() },
        });
      }
    }

    return { message: '退出登录成功' };
  }

  /**
   * 缺字段 / 空字符串 → 抛 BadRequestException
   * Nest 会把它变成 HTTP 400，body 大致为 { statusCode, message, error }
   */
  private assertCredentials(email: string, password: string) {
    if (!email?.trim()) {
      throw new AppException(400, ErrorCode.AUTH_EMAIL_INVALID, 'email 不能为空');
    }
    if (!password?.trim()) {
      throw new AppException(400, ErrorCode.AUTH_PASSWORD_INVALID, 'password 不能为空');
    }

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    if (!emailOk) {
      throw new AppException(400, ErrorCode.AUTH_EMAIL_INVALID, 'email 格式不正确');
    }

    if (password.trim().length < 8) {
      throw new AppException(400, ErrorCode.AUTH_PASSWORD_INVALID, 'password 至少 8 位');
    }
  }

  /** 生成给前端的 refresh 明文 */
  private generateRefreshToken(): string {
    return randomBytes(32).toString('base64url');
    //32 字节随机 → base64url 字符串，给前端
  }

  /** 入库用的哈希 */
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
    // 哈希 → hex 字符串，给 DB
  }

  private async issueTokens(user: { id: string; email: string }) {
    const accessToken = this.jwt.sign({
      sub: user.id,
      email: user.email,
    });
    // 签名 → accessToken，给前端

    const refreshToken = this.generateRefreshToken(); // 生成给前端的 refresh 明文
    const tokenHash = this.hashToken(refreshToken); // 入库用的哈希
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 天

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash, // 入库用的哈希
        expiresAt, // 7 天
      },
    }); // 入库

    return { accessToken, refreshToken }; // 返回给前端的 accessToken 和 refreshToken
  }

  /** 确保用户有个人空间 */
  private async ensurePersonalWorkspace(userId: string) {
    const existing = await this.prisma.workspace.findFirst({
      where: { ownerId: userId },
      select: { id: true },
    });
    if (existing) return;

    try {
      await this.prisma.workspace.create({
        data: {
          name: '个人空间',
          ownerId: userId,
          members: {
            create: {
              userId,
              role: 'OWNER',
            },
          },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return;
      }
      throw error;
    }
  }
}
