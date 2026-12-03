export interface ShairportMetadataMessage {
    type: string;
    code: string;
    value: string;
}
export type AirPlayPlaybackEvent = 'start' | 'pause' | 'resume' | 'stop';
export type AirPlaySessionStatus = 'idle' | 'playing' | 'paused';
/** State gate that drops all PCM until Shairport reports an active play/resume event. */
export declare class AirPlaySessionGate {
    private status;
    get isActive(): boolean;
    get isPaused(): boolean;
    get current(): AirPlaySessionStatus;
    apply(event: AirPlayPlaybackEvent): void;
    reset(): void;
}
/** Parse Shairport Sync's documented UDP metadata packet: 4-byte type, 4-byte code, raw value. */
export declare function parseShairportMetadata(packet: Buffer): ShairportMetadataMessage | undefined;
export declare function playbackEventForMetadata(message: ShairportMetadataMessage): AirPlayPlaybackEvent | undefined;
export declare function textFieldForMetadata(message: ShairportMetadataMessage): 'title' | 'artist' | 'album' | undefined;
