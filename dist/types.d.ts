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
export type PluginLogLevel = 'error' | 'warn' | 'info' | 'debug';
export type PluginLogger = (message: string, level?: PluginLogLevel) => void;
export interface CastStatus {
    playerState?: string;
    idleReason?: string;
    volume?: {
        level?: number;
        muted?: boolean;
    };
    media?: {
        contentId?: string;
        currentTime?: number;
        metadata?: {
            title?: string;
            artist?: string;
            albumName?: string;
        };
    };
}
