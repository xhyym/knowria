import { asc, eq } from 'drizzle-orm';
import { sqliteDrizzle } from '../database/sqlite-drizzle.ts';
import { users } from '../database/schema/sqlite.ts';
import type { UserRecord, UserRepository, UserStatus } from './user-repository.ts';

function mapUser(row: typeof users.$inferSelect): UserRecord {
  return { id: row.id, displayName: row.displayName, status: row.status as UserStatus, createdAt: row.createdAt };
}

/** 使用 SQLite + Drizzle 保存认证用户目录，业务层只依赖异步仓储端口。 */
export class SqliteUserRepository implements UserRepository {
  async list(): Promise<UserRecord[]> {
    try {
      return (await sqliteDrizzle.select().from(users).orderBy(asc(users.createdAt))).map(mapUser);
    } catch (error) {
      throw new Error('读取 SQLite 用户目录失败', { cause: error });
    }
  }

  async findById(id: string): Promise<UserRecord | undefined> {
    try {
      const [row] = await sqliteDrizzle.select().from(users).where(eq(users.id, id)).limit(1);
      return row ? mapUser(row) : undefined;
    } catch (error) {
      throw new Error(`读取 SQLite 用户失败：${id}`, { cause: error });
    }
  }

  async create(input: { id: string; displayName: string }): Promise<UserRecord> {
    const createdAt = new Date().toISOString();
    try {
      await sqliteDrizzle.insert(users).values({ ...input, status: 'active', createdAt });
      const created = await this.findById(input.id);
      if (!created) throw new Error('用户写入后无法读取');
      return created;
    } catch (error) {
      throw new Error(`创建 SQLite 用户失败：${input.id}`, { cause: error });
    }
  }

  async ensure(input: { id: string; displayName: string }): Promise<UserRecord> {
    const createdAt = new Date().toISOString();
    try {
      await sqliteDrizzle.insert(users).values({ ...input, status: 'active', createdAt }).onConflictDoNothing({ target: users.id });
      const user = await this.findById(input.id);
      if (!user) throw new Error('认证用户同步后无法读取');
      return user;
    } catch (error) {
      throw new Error(`确保 SQLite 用户存在失败：${input.id}`, { cause: error });
    }
  }

  async setStatus(id: string, status: UserStatus): Promise<boolean> {
    try {
      const updated = await sqliteDrizzle.update(users).set({ status }).where(eq(users.id, id)).returning({ id: users.id });
      return updated.length > 0;
    } catch (error) {
      throw new Error(`更新 SQLite 用户状态失败：${id}`, { cause: error });
    }
  }
}
