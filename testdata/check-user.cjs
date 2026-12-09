const { PrismaService } = require('../dist/prisma/prisma.service.js');

(async () => {
  const prisma = new PrismaService();
  const rows = await prisma.user.findMany({
    select: { id: true, username: true, password: true },
    orderBy: { id: 'asc' },
  });
  console.log(JSON.stringify(rows, null, 2));
  await prisma.$disconnect();
})();
