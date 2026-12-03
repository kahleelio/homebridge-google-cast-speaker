export interface ShairportMetadataMessage {
  type: string;
  code: string;
  value: string;
}

export type AirPlayPlaybackEvent = 'start' | 'pause' | 'resume' | 'stop';
export type AirPlaySessionStatus = 'idle' | 'playing' | 'paused';

/** State gate that drops all PCM until Shairport reports an active play/resume event. */
export class AirPlaySessionGate {
  private status: AirPlaySessionStatus = 'idle';

  get isActive(): boolean { return this.status === 'playing'; }
  get isPaused(): boolean { return this.status === 'paused'; }
  get current(): AirPlaySessionStatus { return this.status; }

  apply(event: AirPlayPlaybackEvent): void {
    this.status = event === 'start' || event === 'resume' ? 'playing' : event === 'pause' ? 'paused' : 'idle';
  }

  reset(): void { this.status = 'idle'; }
}

/** Parse Shairport Sync's documented UDP metadata packet: 4-byte type, 4-byte code, raw value. */
export function parseShairportMetadata(packet: Buffer): ShairportMetadataMessage | undefined {
  if (packet.length < 8) return undefined;
  return {
    type: packet.toString('ascii', 0, 4),
    code: packet.toString('ascii', 4, 8),
    value: packet.subarray(8).toString('utf8').replace(/\0+$/, ''),
  };
}

export function playbackEventForMetadata(message: ShairportMetadataMessage): AirPlayPlaybackEvent | undefined {
  if (message.type !== 'ssnc') return undefined;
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

export function textFieldForMetadata(message: ShairportMetadataMessage): 'title' | 'artist' | 'album' | undefined {
  if (message.type !== 'core') return undefined;
  switch (message.code) {
    case 'minm': return 'title';
    case 'asar': return 'artist';
    case 'asal': return 'album';
    default: return undefined;
  }
}
