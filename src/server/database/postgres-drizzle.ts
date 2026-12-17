import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { postgresDrizzleSchema } from './schema/postgres.ts';

export type PostgresDrizzleDatabase = ReturnType<typeof drizzle<typeof postgresDrizzleSchema>>;

export interface PostgresDatabaseConnection {
  client: ReturnType<typeof postgres>;
  orm: PostgresDrizzleDatabase;
  close(): Promise<void>;
}

/** 按云端服务的连接池边界创建 PostgreSQL + Drizzle 数据库连接。 */
export function createPostgresDatabase(connectionString: string): PostgresDatabaseConnection {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch (error) {
    throw new Error('PostgreSQL 连接字符串格式无效', { cause: error });
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username) {
    throw new Error('PostgreSQL 连接字符串必须包含 postgres 协议、主机和用户名');
  }

  const client = postgres(connectionString, {
    connect_timeout: 10,
    idle_timeout: 20,
    max: 10,
    max_lifetime: 30 * 60,
    prepare: false,
  });
  const orm = drizzle(client, { schema: postgresDrizzleSchema });
  return {
    client,
    orm,
    async close(): Promise<void> {
      try {
        await client.end({ timeout: 5 });
      } catch (error) {
        throw new Error('关闭 PostgreSQL 连接池失败', { cause: error });
      }
    },
  };
}

/** 按部署显式指定的目录执行 Drizzle 迁移，避免打包路径隐式决定迁移来源。 */
export async function migratePostgresDatabase(connection: PostgresDatabaseConnection, migrationsFolder: string): Promise<void> {
  try {
    await migrate(connection.orm, { migrationsFolder });
  } catch (error) {
    throw new Error(`执行 PostgreSQL Drizzle 迁移失败：${migrationsFolder}`, { cause: error });
  }
}
