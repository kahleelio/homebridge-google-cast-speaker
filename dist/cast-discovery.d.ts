import type { SpeakerConfig } from './types.js';
export interface CastMdnsRecord {
    name?: string;
    addresses?: string[];
    port: number;
    txt?: Record<string, string>;
}
/** Google Cast's `fn` TXT value is the user-facing device name; `name` is usually an ID slug. */
export declare function speakerConfigFromCastRecord(record: CastMdnsRecord): SpeakerConfig | undefined;
