import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    select: { id: true, email: true },
  });

  for (const user of users) {
    const existing = await prisma.workspace.findFirst({
      where: { ownerId: user.id },
      select: { id: true },
    });

    if (existing) {
      console.log(`skip ${user.email}`);
      continue;
    }

    await prisma.$transaction(async (tx) => {
      await tx.workspace.create({
        data: {
          name: '个人空间',
          ownerId: user.id,
          members: {
            create: {
              userId: user.id,
              role: 'OWNER',
            },
          },
        },
      });
    });

    console.log(`backfill ${user.email}`);
  }
}

await main();
await prisma.$disconnect();
