import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, buildConnector, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { loadEnvConfig } from '../env.ts';
// @ts-ignore Node 24 直接执行 TypeScript 需要保留扩展名，项目配置未启用 allowImportingTsExtensions。
import { isPrivateAddress } from '../network/private-address.ts';

class PrivateNetworkError extends Error {
  constructor(hostname: string) {
    super(`当前部署不允许 MCP 扩展访问本机或内网地址：${hostname}`);
    this.name = 'PrivateNetworkError';
  }
}

/** 在建立连接时校验实际地址，因此重定向和 DNS 重绑定也无法绕过。 */
export function createPublicOnlyDispatcher(): Agent {
  const connect = buildConnector({
    lookup(hostname, options, callback) {
      lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) {
          callback(error, '', 0);
          return;
        }
        const first = addresses[0];
        if (!first || addresses.some(item => isPrivateAddress(item.address))) {
          callback(new PrivateNetworkError(hostname), '', 0);
          return;
        }
        if (options.all) callback(null, addresses);
        else callback(null, first.address, first.family);
      });
    },
  });
  return new Agent({
    connect(options, callback) {
      const hostname = options.hostname.replace(/^\[|\]$/gu, '');
      // 直接使用 IP 的地址不会触发 lookup，需要单独校验。
      if (isIP(hostname) && isPrivateAddress(hostname)) {
        callback(new PrivateNetworkError(hostname), null);
        return;
      }
      connect(options, callback);
    },
  });
}

let publicOnlyDispatcher: Agent | undefined;
let privateNetworkAllowed: boolean | undefined;

/** MCP 与 OAuth 的出站请求统一入口，云端部署默认禁止访问内网。 */
export async function guardedMcpFetch(url: string, init: RequestInit = {}): Promise<Response> {
  privateNetworkAllowed ??= loadEnvConfig().mcpAllowPrivateNetwork;
  if (privateNetworkAllowed) return fetch(url, init);
  publicOnlyDispatcher ??= createPublicOnlyDispatcher();
  try {
    return await undiciFetch(url, { ...init, dispatcher: publicOnlyDispatcher } as UndiciRequestInit) as unknown as Response;
  } catch (error) {
    if (error instanceof Error && error.cause instanceof PrivateNetworkError) throw error.cause;
    throw error;
  }
}
