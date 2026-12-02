import { createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export function stableId(input: string): string {
  return createHash('sha256').update(input.trim().toLowerCase()).digest('hex').slice(0, 32);
}

export function stableMac(input: string): string {
  const bytes = createHash('sha256').update(input).digest().subarray(0, 6);
  bytes[0] = (bytes[0]! & 0xfe) | 0x02;
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
}

export function selectIPv4(override?: string): string {
  if (override) {
    if (!isIPv4(override) || override.startsWith('127.')) throw new Error(`Invalid LAN IPv4 override: ${override}`);
    return override;
  }
  const all = networkInterfaces();
  const candidates = Object.values(all).flatMap((items) => items ?? []).filter((item) => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.'));
  const preferred = candidates.find((item) => item.address.startsWith('192.168.')) ?? candidates[0];
  if (!preferred) throw new Error('No non-loopback LAN IPv4 interface is available; configure an IPv4 override.');
  return preferred.address;
}
