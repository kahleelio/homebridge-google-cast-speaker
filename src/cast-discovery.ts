import type { SpeakerConfig } from './types.js';

export interface CastMdnsRecord {
  name?: string;
  addresses?: string[];
  port: number;
  txt?: Record<string, string>;
}

/** Google Cast's `fn` TXT value is the user-facing device name; `name` is usually an ID slug. */
export function speakerConfigFromCastRecord(record: CastMdnsRecord): SpeakerConfig | undefined {
  const ip = record.addresses?.find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address));
  if (!ip) return undefined;
  const instanceName = record.name?.trim() ?? '';
  const stableId = record.txt?.id?.trim() || instanceName || ip;
  const modelName = record.txt?.md?.trim().replace(/[-_]+/g, ' ');
  const readableInstance = instanceName
    .replace(/-[0-9a-f]{16,}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  const hasOpaqueSuffix = /-[0-9a-f]{16,}$/i.test(instanceName);
  const fallbackName = modelName || readableInstance
    ? `${modelName || readableInstance}${modelName || hasOpaqueSuffix ? ` ${stableId.slice(-4)}` : ''}`
    : `Google Cast Speaker ${stableId.slice(-4)}`;
  const friendlyName = record.txt?.fn?.trim() || fallbackName;
  return { name: friendlyName, ip, port: record.port, id: stableId };
}
