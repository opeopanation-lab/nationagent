// No demo data. This script only ensures Prisma can connect.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
async function main() {
  await db.$queryRaw`SELECT 1`;
  console.log("✓ Database ready. Register your account at /register on first run.");
}
main().catch(e => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
