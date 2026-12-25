import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface EnvConfig {
  port: number;
  host: string;
  databaseDriver: 'sqlite' | 'postgres';
  databaseUrl?: string;
  postgresMigrationsFolder: string;
  credentialStorePath: string;
  credentialEncryptionKey?: string;
  dbPath: string;
  storageRoot: string;
  uploadStagingRoot: string;
  ffmpegPath: string;
  ffprobePath: string;
  allowedOrigins: string[];
  /** 是否允许 MCP 扩展访问本机与内网，启用 OIDC 的部署默认禁止。 */
  mcpAllowPrivateNetwork: boolean;
  identity: {
    issuer?: string;
    clientId?: string;
    audience: string[];
    jwksUrl?: string;
    instanceAdminSubjects: string[];
  };
}

function parseEnvFile(filePath: string): Record<string, string> {
  try {
    const source = readFileSync(filePath, 'utf8');
    const entries: Record<string, string> = {};
    for (const line of source.split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const separator = trimmed.indexOf('=');
      if (separator < 1) continue;
      const key = trimmed.slice(0, separator).trim();
      let value = trimmed.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      entries[key] = value;
    }
    return entries;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`读取环境配置失败：${filePath}`, { cause: error });
  }
}

export function loadEnvConfig(): EnvConfig {
  const localValues = parseEnvFile(resolve(process.cwd(), '.env.local'));
  const regularValues = parseEnvFile(resolve(process.cwd(), '.env'));
  const values = { ...regularValues, ...localValues };
  const env = (key: string, fallback = ''): string => process.env[key] ?? values[key] ?? fallback;
  const portValue = Number(env('KNOWRIA_SERVER_PORT', env('PORT', '4879')));
  const issuer = env('KNOWRIA_AUTH_ISSUER').trim();
  const clientId = env('KNOWRIA_AUTH_CLIENT_ID').trim();
  const audience = env('KNOWRIA_AUTH_AUDIENCE').split(',').map(value => value.trim()).filter(Boolean);
  const jwksUrl = env('KNOWRIA_AUTH_JWKS_URL').trim();
  const authConfigured = Boolean(issuer || audience.length || jwksUrl);
  if (authConfigured && (!issuer || !clientId || audience.length === 0 || !jwksUrl)) {
    throw new Error('云端认证必须同时配置 KNOWRIA_AUTH_ISSUER、KNOWRIA_AUTH_CLIENT_ID、KNOWRIA_AUTH_AUDIENCE 和 KNOWRIA_AUTH_JWKS_URL');
  }
  const allowedOriginsValue = env('KNOWRIA_ALLOWED_ORIGINS');
  const allowedOrigins = (allowedOriginsValue
    ? allowedOriginsValue.split(',')
    : ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:5188', 'http://localhost:5188'])
    .map(value => value.trim())
    .filter(Boolean);
  for (const origin of allowedOrigins) {
    let parsedOrigin: URL;
    try { parsedOrigin = new URL(origin); }
    catch (error) { throw new Error(`KNOWRIA_ALLOWED_ORIGINS 包含无效来源：${origin}`, { cause: error }); }
    const localHttp = parsedOrigin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsedOrigin.hostname);
    if (parsedOrigin.origin !== origin || (!localHttp && parsedOrigin.protocol !== 'https:')) {
      throw new Error(`允许来源必须是 HTTPS origin，只有本机开发地址可以使用 HTTP：${origin}`);
    }
  }
  const host = env('KNOWRIA_SERVER_HOST', '127.0.0.1').trim();
  const localHost = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
  if (!localHost && !authConfigured) throw new Error('服务监听非本机地址时必须配置完整的 OIDC 认证');
  const databaseDriver = env('KNOWRIA_DATABASE_DRIVER', 'sqlite').trim().toLowerCase();
  if (databaseDriver !== 'sqlite' && databaseDriver !== 'postgres') throw new Error('KNOWRIA_DATABASE_DRIVER 只能是 sqlite 或 postgres');
  const databaseUrl = env('KNOWRIA_DATABASE_URL').trim();
  if (databaseDriver === 'postgres' && !databaseUrl) throw new Error('PostgreSQL 模式必须配置 KNOWRIA_DATABASE_URL');
  const credentialEncryptionKey = env('KNOWRIA_CREDENTIAL_ENCRYPTION_KEY').trim();
  if (databaseDriver === 'postgres' && !/^[a-f0-9]{64}$/iu.test(credentialEncryptionKey)) {
    throw new Error('PostgreSQL 模式必须配置 64 位十六进制 KNOWRIA_CREDENTIAL_ENCRYPTION_KEY');
  }
  const mcpPrivateNetworkValue = env('KNOWRIA_MCP_ALLOW_PRIVATE_NETWORK').trim().toLowerCase();
  if (mcpPrivateNetworkValue && !['true', 'false'].includes(mcpPrivateNetworkValue)) {
    throw new Error('KNOWRIA_MCP_ALLOW_PRIVATE_NETWORK 只能是 true 或 false');
  }
  return {
    port: Number.isInteger(portValue) && portValue > 0 && portValue <= 65535 ? portValue : 4879,
    host,
    databaseDriver,
    ...(databaseUrl ? { databaseUrl } : {}),
    postgresMigrationsFolder: env('KNOWRIA_POSTGRES_MIGRATIONS_FOLDER', 'src/server/database/migrations/postgres'),
    credentialStorePath: env('KNOWRIA_CREDENTIAL_STORE_PATH', 'data/credentials.enc'),
    ...(credentialEncryptionKey ? { credentialEncryptionKey } : {}),
    dbPath: env('KNOWRIA_DB_PATH', 'data/knowria.db'),
    storageRoot: env('KNOWRIA_STORAGE_ROOT', 'data/files'),
    uploadStagingRoot: env('KNOWRIA_UPLOAD_STAGING_ROOT', 'data/staging/uploads'),
    ffmpegPath: env('KNOWRIA_FFMPEG_PATH', 'ffmpeg'),
    ffprobePath: env('KNOWRIA_FFPROBE_PATH', 'ffprobe'),
    allowedOrigins,
    mcpAllowPrivateNetwork: mcpPrivateNetworkValue ? mcpPrivateNetworkValue === 'true' : !authConfigured,
    identity: {
      ...(issuer ? { issuer } : {}),
      ...(clientId ? { clientId } : {}),
      audience,
      ...(jwksUrl ? { jwksUrl } : {}),
      instanceAdminSubjects: env('KNOWRIA_AUTH_INSTANCE_ADMIN_SUBJECTS').split(',').map(value => value.trim()).filter(Boolean),
    },
  };
}
