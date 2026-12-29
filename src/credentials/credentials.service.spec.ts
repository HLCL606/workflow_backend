import { ConfigService } from '@nestjs/config';
import { CredentialsService } from './credentials.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  decodeCredentialsKey,
  encryptApiKey,
} from '../common/crypto/credentials-crypto.js';

const masterKeyBase64 = Buffer.alloc(32, 7).toString('base64');
const masterKey = decodeCredentialsKey(masterKeyBase64);
const plainApiKey = 'sk-test-deepseek-key';

describe('CredentialsService.getPlainApiKey', () => {
  const prisma = {
    workspaceMember: { findFirst: vi.fn() },
    workspaceProviderCredential: { findUnique: vi.fn() },
  };
  const config = {
    get: vi.fn().mockReturnValue(masterKeyBase64),
  };

  const service = new CredentialsService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
  );

  beforeEach(() => {
    prisma.workspaceMember.findFirst.mockReset();
    prisma.workspaceProviderCredential.findUnique.mockReset();
    prisma.workspaceMember.findFirst.mockResolvedValue({ workspaceId: 'ws-1' });
  });

  it('已配置时能解密出原文', async () => {
    prisma.workspaceProviderCredential.findUnique.mockResolvedValue({
      encryptedApiKey: encryptApiKey(plainApiKey, masterKey),
    });

    await expect(service.getPlainApiKey('user-1', 'deepseek')).resolves.toBe(plainApiKey);
    expect(prisma.workspaceProviderCredential.findUnique).toHaveBeenCalledWith({
      where: {
        workspaceId_provider: { workspaceId: 'ws-1', provider: 'deepseek' },
      },
    });
  });

  it('还没配 Key 时返回 null', async () => {
    prisma.workspaceProviderCredential.findUnique.mockResolvedValue(null);

    await expect(service.getPlainApiKey('user-1', 'deepseek')).resolves.toBeNull();
  });
});
