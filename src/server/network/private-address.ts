import { isIP } from 'node:net';

function isPrivateIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [first, second] = octets as [number, number, number, number];
  const third = octets[2] ?? -1;
  return first === 0 || first === 10 || first === 127 || (first === 100 && second >= 64 && second <= 127) || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && (second === 0 || second === 2 || second === 88 && third === 99 || second === 168)) || (first === 198 && (second === 18 || second === 19 || second === 51 && third === 100)) || (first === 203 && second === 0 && third === 113) || first >= 224;
}

/** 判断地址是否属于本机、私有或保留网段，无法识别的地址按私有处理。 */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) return isPrivateIpv4(address);
  const normalized = address.toLowerCase().split('%')[0] ?? '';
  if (isIP(normalized) !== 6) return true;
  if (normalized.startsWith('::ffff:')) return isPrivateIpv4(normalized.slice(7));
  if (normalized.startsWith('2001:db8:')) return true;
  return !/^[23]/u.test(normalized);
}
