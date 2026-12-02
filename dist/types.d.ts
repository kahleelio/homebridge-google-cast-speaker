export interface SpeakerConfig {
    name: string;
    ip: string;
    port?: number;
    id?: string;
}
export interface PluginConfig {
    name?: string;
    discover?: boolean;
    speakers?: SpeakerConfig[];
    ipv4?: string;
    syncVolume?: boolean;
    logLevel?: 'error' | 'warn' | 'info' | 'debug';
    shairportSyncPath?: string;
}
export interface CastStatus {
    playerState?: string;
    volume?: {
        level?: number;
        muted?: boolean;
    };
}
