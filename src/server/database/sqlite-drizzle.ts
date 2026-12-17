import { drizzle } from 'drizzle-orm/sqlite-proxy';
import type { SQLInputValue } from 'node:sqlite';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { database } from '../db.ts';
import { sqliteDrizzleSchema } from './schema/sqlite.ts';

type SqliteQueryMethod = 'run' | 'all' | 'values' | 'get';

function asSqliteParameters(parameters: unknown[]): SQLInputValue[] {
  return parameters.map((value, index): SQLInputValue => {
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
    if (ArrayBuffer.isView(value)) return value as NodeJS.ArrayBufferView;
    throw new Error(`Drizzle SQLite 查询包含不支持的参数类型，位置 ${index + 1}`);
  });
}

/** 通过 Drizzle SQLite Proxy 桥接 Node 内置 SQLite，事务仍使用现有连接。 */
async function executeSqliteQuery(query: string, parameters: unknown[], method: SqliteQueryMethod): Promise<{ rows: unknown[] }> {
  let statement;
  try {
    statement = database.prepare(query);
    statement.setReturnArrays(true);
  } catch (error) {
    throw new Error(`准备 Drizzle SQLite 查询失败：${query.slice(0, 160)}`, { cause: error });
  }
  const values = asSqliteParameters(parameters);
  try {
    if (method === 'run') {
      statement.run(...values);
      return { rows: [] };
    }
    if (method === 'get') {
      const row = statement.get(...values);
      // Drizzle 的 sqlite-proxy 将 get 的 rows 直接当作一行读取，未命中必须传 undefined。
      return { rows: row as unknown as unknown[] };
    }
    return { rows: statement.all(...values) as unknown as unknown[][] };
  } catch (error) {
    throw new Error(`执行 Drizzle SQLite 查询失败：${query.slice(0, 160)}`, { cause: error });
  }
}

export const sqliteDrizzle = drizzle(executeSqliteQuery, { schema: sqliteDrizzleSchema });
