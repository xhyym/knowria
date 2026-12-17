import { defineConfig } from 'drizzle-kit';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readLocalDatabaseUrl(): string | undefined {
  if (process.env.KNOWRIA_DATABASE_URL) return process.env.KNOWRIA_DATABASE_URL;
  try {
    const localEnvironment = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8');
    for (const line of localEnvironment.split(/\r?\n/u)) {
      const entry = line.trim();
      if (!entry || entry.startsWith('#')) continue;
      const separator = entry.indexOf('=');
      if (separator < 0 || entry.slice(0, separator).trim() !== 'KNOWRIA_DATABASE_URL') continue;
      return entry.slice(separator + 1).trim().replace(/^(["'])(.*)\1$/u, '$2');
    }
    return undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('读取 PostgreSQL 本地开发连接配置失败：.env.local', { cause: error });
  }
}

const databaseUrl = readLocalDatabaseUrl();

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/server/database/schema/postgres.ts',
  out: './src/server/database/migrations/postgres',
  ...(databaseUrl ? { dbCredentials: { url: databaseUrl } } : {}),
});
