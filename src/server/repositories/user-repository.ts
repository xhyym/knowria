
export type UserStatus = 'active' | 'disabled';

export interface UserRecord {
  id: string;
  displayName: string;
  status: UserStatus;
  createdAt: string;
}

/** 用户目录数据访问端口，不保存登录凭据或认证令牌。 */
export interface UserRepository {
  list(): Promise<UserRecord[]>;
  findById(id: string): Promise<UserRecord | undefined>;
  create(input: { id: string; displayName: string }): Promise<UserRecord>;
  ensure(input: { id: string; displayName: string }): Promise<UserRecord>;
  setStatus(id: string, status: UserStatus): Promise<boolean>;
}
