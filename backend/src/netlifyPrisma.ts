import { PrismaClient } from '../generated/prisma/index.js';
import { getNetlifyDatabaseUrl } from './dbDiagnostics.js';

export function createNetlifyPrismaClient(rawUrl = process.env.DATABASE_URL): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: getNetlifyDatabaseUrl(rawUrl) } },
  });
}
