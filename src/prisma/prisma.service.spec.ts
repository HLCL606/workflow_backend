import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from './prisma.service.js';

describe('PrismaService', () => {
  const originalUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    process.env.DATABASE_URL =
      originalUrl ??
      'postgresql://workflow:workflow123@localhost:5432/workflow_db?schema=public';
  });

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalUrl;
    }
  });

  it('throws when DATABASE_URL is missing', () => {
    delete process.env.DATABASE_URL;
    expect(() => new PrismaService()).toThrow('DATABASE_URL is not set');
  });

  it('creates a client with the pg adapter', async () => {
    const prisma = new PrismaService();
    await expect(prisma.$connect()).resolves.toBeUndefined();
    await prisma.$disconnect();
  });
});
