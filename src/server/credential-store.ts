import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync as readFileSyncNode, writeFileSync as writeFileSyncNode } from 'node:fs';
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import type { Entry as KeyringEntry } from '@napi-rs/keyring';

const SERVICE_NAME = 'com.knowria.desktop';
const LEGACY_SERVICE_NAME = 'Knowria';
const LINUX_OPTIONS = process.platform === 'linux' ? { linux: { store: 'secret-service' as const } } : undefined;
const require = createRequire(import.meta.url);

type KeyringEntryConstructor = typeof import('@napi-rs/keyring').Entry;

/** 凭据端口保持同步以兼容现有 SQLite 事务，云端实现可接入启动时装载的密钥缓存。 */
export interface CredentialStore {
  set(name: string, value: string): void;
  get(name: string): string | undefined;
  delete(name: string): void;
}

interface EncryptedCredential {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface EncryptedCredentialFile {
  version: 1;
  entries: Record<string, EncryptedCredential>;
}

/** PostgreSQL 服务端使用 AES-256-GCM 文件凭据库，避免依赖无桌面的系统密钥环。 */
export class EncryptedFileCredentialStore implements CredentialStore {
  private readonly filePath: string;
  private readonly encryptionKey: Buffer;
  private readonly entries: Record<string, EncryptedCredential>;

  constructor(filePath: string, encryptionKeyHex: string) {
    if (!/^[a-f0-9]{64}$/iu.test(encryptionKeyHex)) throw new Error('凭据加密密钥必须是 64 位十六进制值');
    this.filePath = resolve(filePath);
    this.encryptionKey = Buffer.from(encryptionKeyHex, 'hex');
    this.entries = this.readEntries();
  }

  set(name: string, value: string): void {
    this.validateName(name);
    if (!value) {
      this.delete(name);
      return;
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    cipher.setAAD(Buffer.from(name, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    this.entries[name] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
    this.persist();
  }

  get(name: string): string | undefined {
    this.validateName(name);
    const entry = this.entries[name];
    if (!entry) return undefined;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, Buffer.from(entry.iv, 'base64'));
      decipher.setAAD(Buffer.from(name, 'utf8'));
      decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(entry.ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch (error) {
      throw new Error(`解密服务端凭据失败：${name}，请检查加密密钥和凭据文件`, { cause: error });
    }
  }

  delete(name: string): void {
    this.validateName(name);
    if (!(name in this.entries)) return;
    delete this.entries[name];
    this.persist();
  }

  private readEntries(): Record<string, EncryptedCredential> {
    try {
      const source = readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(source) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('凭据文件根节点格式无效');
      const file = parsed as Partial<EncryptedCredentialFile>;
      if (file.version !== 1 || !file.entries || typeof file.entries !== 'object' || Array.isArray(file.entries)) {
        throw new Error('凭据文件版本或条目格式无效');
      }
      const entries: Record<string, EncryptedCredential> = {};
      for (const [name, value] of Object.entries(file.entries)) {
        if (!value || typeof value !== 'object'
          || typeof value.iv !== 'string' || typeof value.tag !== 'string' || typeof value.ciphertext !== 'string') {
          throw new Error(`凭据条目格式无效：${name}`);
        }
        entries[name] = { iv: value.iv, tag: value.tag, ciphertext: value.ciphertext };
      }
      return entries;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new Error(`读取加密凭据文件失败：${this.filePath}`, { cause: error });
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.filePath}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
    let descriptor: number | undefined;
    try {
      descriptor = openSync(temporaryPath, 'wx', 0o600);
      writeFileSync(descriptor, JSON.stringify({ version: 1, entries: this.entries } satisfies EncryptedCredentialFile), 'utf8');
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      renameSync(temporaryPath, this.filePath);
      chmodSync(this.filePath, 0o600);
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      try { unlinkSync(temporaryPath); } catch { /* 暂存文件可能尚未创建或已完成重命名。 */ }
      throw new Error(`写入加密凭据文件失败：${this.filePath}`, { cause: error });
    }
  }

  private validateName(name: string): void {
    if (typeof name !== 'string' || !name.trim() || name.length > 200 || name.includes('\0')) throw new Error('凭据名称无效');
  }
}

/**
 * 桌面本地加密文件凭据库的主密钥：首次运行生成 256 位随机密钥并以 0600 权限保存到本机。
 * 不依赖系统钥匙串，因此应用未签名或每次重新打包也不会触发「登录钥匙串」密码弹窗。
 */
export function ensureLocalCredentialMasterKey(keyFilePath: string): string {
  const fullPath = resolve(keyFilePath);
  mkdirSync(dirname(fullPath), { recursive: true, mode: 0o700 });
  if (existsSync(fullPath)) {
    const existing = readFileSyncNode(fullPath, 'utf8').trim();
    if (!/^[a-f0-9]{64}$/iu.test(existing)) {
      throw new Error('本机凭据主密钥文件格式无效，请检查文件是否被损坏');
    }
    chmodSync(fullPath, 0o600);
    return existing.toLowerCase();
  }
  const generated = randomBytes(32).toString('hex');
  try {
    writeFileSyncNode(fullPath, generated, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST' && existsSync(fullPath)) {
      const concurrent = readFileSyncNode(fullPath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/iu.test(concurrent)) return concurrent.toLowerCase();
    }
    throw error;
  }
  chmodSync(fullPath, 0o600);
  return generated;
}

function createEntry(name: string, serviceName = SERVICE_NAME): KeyringEntry {
  const keyring = require('@napi-rs/keyring') as typeof import('@napi-rs/keyring');
  const Entry = keyring.Entry as KeyringEntryConstructor;
  return new Entry(serviceName, name, LINUX_OPTIONS);
}

const operatingSystemCredentialStore: CredentialStore = {
  set(name, value) {
    const entry = createEntry(name);
    if (value) entry.setPassword(value);
    else {
      createEntry(name, LEGACY_SERVICE_NAME).deletePassword();
      entry.deletePassword();
    }
  },
  get(name) {
    const currentValue = createEntry(name).getPassword();
    if (currentValue !== null) return currentValue;

    try {
      const legacyValue = createEntry(name, LEGACY_SERVICE_NAME).getPassword();
      if (legacyValue === null) return undefined;

      // 先写入新版服务名，旧凭据保留作回滚副本，后续用户修改或删除时再清理。
      createEntry(name).setPassword(legacyValue);
      console.info(`已将旧版系统凭据迁移到 Knowria 应用专属条目：${name}`);
      return legacyValue;
    } catch (error) {
      // 旧版条目可能受旧应用签名或系统授权限制，保留现有配置回退路径并记录原因。
      console.warn(`读取或迁移旧版系统凭据失败，当前配置将按未找到旧凭据处理：${name}`, error);
      return undefined;
    }
  },
  delete(name) {
    createEntry(name, LEGACY_SERVICE_NAME).deletePassword();
    createEntry(name).deletePassword();
  },
};

let credentialStore: CredentialStore = operatingSystemCredentialStore;
let credentialStoreRegistered = false;
let credentialStoreUsed = false;

/** 在数据库首次读取配置前注入部署级凭据实现，重复注册会报错避免静默替换。 */
export function registerCredentialStore(store: CredentialStore): void {
  if (credentialStoreRegistered || credentialStoreUsed) throw new Error('凭据存储必须在数据库读取凭据前注册，且只能注册一次');
  if (!store || typeof store.get !== 'function' || typeof store.set !== 'function' || typeof store.delete !== 'function') {
    throw new Error('凭据存储实现缺少必要操作');
  }
  credentialStore = store;
  credentialStoreRegistered = true;
}

/** 返回当前凭据存储的保护方式（只读标识，绝不读取或返回任何密钥内容） */
export function getCredentialStoreKind(): 'os-keychain' | 'encrypted-file' {
  return credentialStore instanceof EncryptedFileCredentialStore ? 'encrypted-file' : 'os-keychain';
}

/** 敏感凭据仅进入操作系统凭据管理器，不写入 SQLite 配置 JSON。 */
export function setCredential(name: string, value: string): void {
  try {
    credentialStoreUsed = true;
    credentialStore.set(name, value);
  } catch (error) {
    throw new Error(`保存凭据失败：${name}`, { cause: error });
  }
}

export function getCredential(name: string): string | undefined {
  try {
    credentialStoreUsed = true;
    return credentialStore.get(name);
  } catch (error) {
    throw new Error(`读取凭据失败：${name}`, { cause: error });
  }
}

export function deleteCredential(name: string): void {
  try {
    credentialStoreUsed = true;
    credentialStore.delete(name);
  } catch (error) {
    throw new Error(`删除凭据失败：${name}`, { cause: error });
  }
}
