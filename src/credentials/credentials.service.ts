import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-code.js';
import {
  decodeCredentialsKey,
  decryptApiKey,
  encryptApiKey,
  makeKeyHint,
} from '../common/crypto/credentials-crypto.js';
import {
  allowedProviders,
  type ProviderName,
  type SaveCredentialInput,
} from './credentials.schemas.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  //获取工作空间的所有凭证
  async list(userId: string) {
    const workspaceId = await this.getCurrentWorkspaceId(userId);
    const rows = await this.prisma.workspaceProviderCredential.findMany({
      where: { workspaceId },
    });
    const byProvider = new Map(rows.map((row) => [row.provider, row]));

    return allowedProviders.map((provider) => {
      const row = byProvider.get(provider);
      return this.toResponse(provider, row ?? null);
    });
  }

  //保存凭证
  async save(userId: string, provider: ProviderName, input: SaveCredentialInput) {
    const workspaceId = await this.getCurrentWorkspaceId(userId);
    const encryptionKey = this.getEncryptionKey();
    const apiKey = input.apiKey;
    const encryptedApiKey = encryptApiKey(apiKey, encryptionKey);
    const keyHint = makeKeyHint(apiKey);

    const row = await this.prisma.workspaceProviderCredential.upsert({
      where: {
        workspaceId_provider: { workspaceId, provider },
      },
      create: {
        workspaceId,
        provider,
        encryptedApiKey,
        keyHint,
      },
      update: {
        encryptedApiKey,
        keyHint,
      },
    });

    return this.toResponse(provider, row);
  }

  /**
   * 运行工作流时取出当前空间某一家供应商的明文 Key。
   * 没配过就返回 null，让调用方把 LLM 节点标成失败。
   * 这个方法不走 HTTP，明文不能回给前端。
   */
  async getPlainApiKey(userId: string, provider: ProviderName): Promise<string | null> {
    const workspaceId = await this.getCurrentWorkspaceId(userId);
    const row = await this.prisma.workspaceProviderCredential.findUnique({
      where: {
        workspaceId_provider: { workspaceId, provider },
      },
    });

    if (!row) {
      return null;
    }

    return decryptApiKey(row.encryptedApiKey, this.getEncryptionKey());
  }

  //获取当前工作空间ID
  private async getCurrentWorkspaceId(userId: string): Promise<string> {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { userId },
      select: { workspaceId: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!member) {
      throw new AppException(404, ErrorCode.WORKSPACE_NOT_FOUND, '工作空间不存在');
    }

    return member.workspaceId;
  }

  //获取加密密钥
  private getEncryptionKey(): Buffer {
    const base64Key = this.config.get<string>('CREDENTIALS_ENCRYPTION_KEY');
    if (!base64Key) {
      throw new Error('CREDENTIALS_ENCRYPTION_KEY is not set');
    }
    return decodeCredentialsKey(base64Key);
  }

  //转换响应数据
  private toResponse(provider: string, row: { keyHint: string; updatedAt: Date } | null) {
    return {
      provider,
      configured: row !== null,
      keyHint: row ? `****${row.keyHint}` : null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  }
}
