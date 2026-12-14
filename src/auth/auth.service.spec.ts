import { BadRequestException } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('AuthService', () => {
  const service = new AuthService(new PrismaService());

  it('login 正常返回假 token', () => {
    const result = service.login('demo@example.com', '123456');
    expect(result.accessToken).toBe('mock-token-for-learning');
    expect(result.user.email).toBe('demo@example.com');
  });

  it('login 缺 email → BadRequestException', () => {
    expect(() => service.login('', '123456')).toThrow(BadRequestException);
  });

  it('login 缺 password → BadRequestException', () => {
    expect(() => service.login('demo@example.com', '  ')).toThrow(
      BadRequestException,
    );
  });

  it('register 缺 email → BadRequestException', () => {
    expect(() => service.register('', '123456')).toThrow(BadRequestException);
  });
});
