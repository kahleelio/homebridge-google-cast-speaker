import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export interface IPv4Selection { address: string; interfaceName: string }

export function stableId(input: string): string {
  return createHash('sha256').update(input.trim().toLowerCase()).digest('hex').slice(0, 32);
}

export function stableMac(input: string): string {
  const bytes = createHash('sha256').update(input).digest().subarray(0, 6);
  bytes[0] = (bytes[0]! & 0xfe) | 0x02;
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
}

export function selectIPv4(override?: string): string {
  return selectIPv4Interface(override).address;
}

export function selectIPv4Interface(override?: string): IPv4Selection {
  const all = networkInterfaces();
  if (override) {
    if (!isIPv4(override) || override.startsWith('127.')) throw new Error(`Invalid LAN IPv4 override: ${override}`);
    const match = Object.entries(all).flatMap(([interfaceName, items]) => (items ?? []).map((item) => ({ interfaceName, item })))
      .find(({ item }) => item.family === 'IPv4' && item.address === override && !item.internal);
    if (!match) throw new Error(`IPv4 override ${override} is not assigned to a local network interface`);
    return { address: override, interfaceName: match.interfaceName };
  }
  const route = activeMulticastRoute(all);
  if (route) return route;
  const candidates = Object.entries(all).flatMap(([interfaceName, items]) => (items ?? []).map((item) => ({ interfaceName, item })))
    .filter(({ interfaceName, item }) => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.') && !/^(docker\d*|podman\d*|veth|virbr|tailscale|wg\d*|tun\d*|tap\d*|zt|br-[0-9a-f]+)/i.test(interfaceName))
    .sort((a, b) => interfacePriority(b.interfaceName) - interfacePriority(a.interfaceName));
  const preferred = candidates[0];
  if (!preferred) throw new Error('No non-loopback LAN IPv4 interface is available; configure an IPv4 override.');
  return { address: preferred.item.address, interfaceName: preferred.interfaceName };
}

function activeMulticastRoute(all: ReturnType<typeof networkInterfaces>): IPv4Selection | undefined {
  try {
    const output = execFileSync('ip', ['-4', 'route', 'get', '224.0.0.251'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] });
    const interfaceName = /\bdev\s+(\S+)/.exec(output)?.[1];
    const address = /\bsrc\s+(\d+\.\d+\.\d+\.\d+)/.exec(output)?.[1];
    if (!interfaceName || !address) return undefined;
    const isLocal = all[interfaceName]?.some((item) => item.family === 'IPv4' && item.address === address && !item.internal);
    if (isLocal) return { address, interfaceName };
  } catch { /* iproute2 is optional; fall back to the active interface list. */ }
  return undefined;
}

function interfacePriority(interfaceName: string): number {
  if (/^(en|eth|wlan|wl|bond|br\d)/i.test(interfaceName)) return 1;
  return 0;
}
