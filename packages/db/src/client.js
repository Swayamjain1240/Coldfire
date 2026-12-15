import { PrismaClient } from "@prisma/client";

// One Prisma client per process. Reuse it across hot reloads in dev.
const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__coldfirePrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "production" ? ["error"] : ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__coldfirePrisma = prisma;
}

export default prisma;
