import type { CastStatus, SpeakerConfig } from './types.js';
export declare class CastDevice {
    readonly config: SpeakerConfig;
    private readonly log;
    private client?;
    private receiver?;
    private connecting?;
    private stopped;
    private retry?;
    private volumePoll?;
    private delay;
    private readonly statusListeners;
    constructor(config: SpeakerConfig, log: (message: string) => void);
    connect(): Promise<void>;
    onStatus(listener: (status: CastStatus) => void): () => void;
    play(): Promise<void>;
    pause(): Promise<void>;
    stopPlayback(): Promise<void>;
    setVolume(level: number): Promise<void>;
    setMuted(muted: boolean): Promise<void>;
    load(url: string, contentType?: string): Promise<void>;
    close(): void;
    private withReceiver;
    private scheduleRetry;
    private pollVolume;
    private cleanupClient;
}
