import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { defaultGraph } from '../src/apps/default-graph.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  const apps = await prisma.app.findMany({
    where: { draft: null },
    select: { id: true, name: true },
  });

  for (const app of apps) {
    await prisma.workflowDraft.create({
      data: {
        appId: app.id,
        graphJson: defaultGraph,
        revision: 1,
      },
    });
    console.log(`backfill ${app.name} ${app.id}`);
  }
}

await main();
await prisma.$disconnect();
