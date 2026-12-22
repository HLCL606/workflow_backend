import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FilesService } from '../files/files.service.js';
import { AppException } from '../common/errors/app.exception.js';

describe('AuthService', () => {
  const prisma = {
    user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    refreshToken: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  } as unknown as PrismaService;
  const jwt = { sign: vi.fn().mockReturnValue('test-access') } as unknown as JwtService;
  const files = { getAvatarReadUrl: vi.fn() } as unknown as FilesService;
  const service = new AuthService(prisma, jwt, files);

  it('login 缺 email → AppException', async () => {
    await expect(service.login('', '12345678')).rejects.toBeInstanceOf(AppException);
  });

  it('login 缺 password → AppException', async () => {
    await expect(service.login('demo@example.com', '  ')).rejects.toBeInstanceOf(AppException);
  });

  it('register 缺 email → AppException', async () => {
    await expect(service.register('', '12345678')).rejects.toBeInstanceOf(AppException);
  });
});
