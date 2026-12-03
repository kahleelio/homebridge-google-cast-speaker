/** State gate that drops all PCM until Shairport reports an active play/resume event. */
export class AirPlaySessionGate {
    status = 'idle';
    get isActive() { return this.status === 'playing'; }
    get isPaused() { return this.status === 'paused'; }
    get current() { return this.status; }
    apply(event) {
        this.status = event === 'start' || event === 'resume' ? 'playing' : event === 'pause' ? 'paused' : 'idle';
    }
    reset() { this.status = 'idle'; }
}
/** Parse Shairport Sync's documented UDP metadata packet: 4-byte type, 4-byte code, raw value. */
export function parseShairportMetadata(packet) {
    if (packet.length < 8)
        return undefined;
    return {
        type: packet.toString('ascii', 0, 4),
        code: packet.toString('ascii', 4, 8),
        value: packet.subarray(8).toString('utf8').replace(/\0+$/, ''),
    };
}
export function playbackEventForMetadata(message) {
    if (message.type !== 'ssnc')
        return undefined;
    switch (message.code) {
        case 'pbeg': return 'start';
        case 'paus': return 'pause';
        case 'prsm':
        case 'pres': return 'resume';
        case 'pend':
        case 'prmp':
        case 'aend': return 'stop';
        default: return undefined;
    }
}
export function textFieldForMetadata(message) {
    if (message.type !== 'core')
        return undefined;
    switch (message.code) {
        case 'minm': return 'title';
        case 'asar': return 'artist';
        case 'asal': return 'album';
        default: return undefined;
    }
}
//# sourceMappingURL=shairport-metadata.js.map