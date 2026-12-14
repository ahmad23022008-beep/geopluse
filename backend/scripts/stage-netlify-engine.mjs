import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engineName = 'libquery_engine-rhel-openssl-3.0.x.so.node';
const source = resolve(backendRoot, 'generated', 'prisma', engineName);
const target = resolve(backendRoot, 'netlify', engineName);

const sourceStats = statSync(source);
if (!sourceStats.isFile() || sourceStats.size === 0) {
  throw new Error(`Generated Prisma query engine is missing or empty: ${source}`);
}

mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);

const targetStats = statSync(target);
if (targetStats.size !== sourceStats.size) {
  throw new Error(`Staged Prisma query engine size does not match generated file: ${target}`);
}

console.info(`Staged Prisma query engine (${targetStats.size} bytes) at ${target}`);
