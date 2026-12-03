import type { PluginLogger } from './types.js';
export declare class PcmHttpStream {
    private readonly address;
    private readonly onError;
    private readonly log;
    private readonly server;
    private readonly clients;
    private readonly pending;
    private pendingBytes;
    private port?;
    private format?;
    private bufferOverflowReported;
    private failed;
    constructor(address: string, onError: (error: Error) => void, log?: PluginLogger);
    listen(): Promise<void>;
    get url(): string;
    write(data: Buffer, sampleRate: number, channels: number): void;
    reset(): void;
    close(): void;
}
export declare function waveHeader(sampleRate: number, channels: number): Buffer;
