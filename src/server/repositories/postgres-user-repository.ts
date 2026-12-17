import { asc, eq } from 'drizzle-orm';
import type { PostgresDrizzleDatabase } from '../database/postgres-drizzle.ts';
import { users } from '../database/schema/postgres.ts';
import type { UserRecord, UserRepository, UserStatus } from './user-repository.ts';

/** 通过 PostgreSQL + Drizzle 实现云端用户目录读写。 */
export class PostgresUserRepository implements UserRepository {
  constructor(private readonly database: PostgresDrizzleDatabase) {}

  async list(): Promise<UserRecord[]> {
    try {
      return await this.database.select().from(users).orderBy(asc(users.createdAt)).then(rows => rows.map(row => ({
        id: row.id, displayName: row.displayName, status: row.status as UserStatus, createdAt: row.createdAt,
      })));
    } catch (error) {
      throw new Error('读取 PostgreSQL 用户目录失败', { cause: error });
    }
  }

  async findById(id: string): Promise<UserRecord | undefined> {
    try {
      const [row] = await this.database.select().from(users).where(eq(users.id, id)).limit(1);
      return row ? { id: row.id, displayName: row.displayName, status: row.status as UserStatus, createdAt: row.createdAt } : undefined;
    } catch (error) {
      throw new Error(`读取 PostgreSQL 用户失败：${id}`, { cause: error });
    }
  }

  async create(input: { id: string; displayName: string }): Promise<UserRecord> {
    const createdAt = new Date().toISOString();
    try {
      const [row] = await this.database.insert(users).values({ ...input, status: 'active', createdAt }).returning();
      if (!row) throw new Error('INSERT RETURNING 未返回记录');
      return { id: row.id, displayName: row.displayName, status: row.status as UserStatus, createdAt: row.createdAt };
    } catch (error) {
      throw new Error(`创建 PostgreSQL 用户失败：${input.id}`, { cause: error });
    }
  }

  async ensure(input: { id: string; displayName: string }): Promise<UserRecord> {
    const createdAt = new Date().toISOString();
    try {
      const [row] = await this.database.insert(users).values({ ...input, status: 'active', createdAt })
        .onConflictDoNothing({ target: users.id }).returning();
      return row
        ? { id: row.id, displayName: row.displayName, status: row.status as UserStatus, createdAt: row.createdAt }
        : await this.requireExisting(input.id);
    } catch (error) {
      throw new Error(`确保 PostgreSQL 用户存在失败：${input.id}`, { cause: error });
    }
  }

  async setStatus(id: string, status: UserStatus): Promise<boolean> {
    try {
      return (await this.database.update(users).set({ status }).where(eq(users.id, id)).returning({ id: users.id })).length > 0;
    } catch (error) {
      throw new Error(`更新 PostgreSQL 用户状态失败：${id}`, { cause: error });
    }
  }

  private async requireExisting(id: string): Promise<UserRecord> {
    const [row] = await this.database.select().from(users).where(eq(users.id, id)).limit(1);
    if (!row) throw new Error(`用户冲突后无法从 PostgreSQL 读取：${id}`);
    return { id: row.id, displayName: row.displayName, status: row.status as UserStatus, createdAt: row.createdAt };
  }
}
