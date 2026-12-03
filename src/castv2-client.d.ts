declare module 'castv2-client' {
  import { EventEmitter } from 'node:events';
  export interface CastSession {
    appId: string;
    sessionId: string;
    transportId: string;
    namespaces?: Array<{ name: string }>;
  }
  export interface CastMediaMetadata {
    type?: number;
    metadataType?: number;
    title?: string;
    artist?: string;
    albumName?: string;
  }
  export class Client extends EventEmitter {
    connect(options: { host: string; port?: number }, callback: () => void): void;
    launch<T>(receiver: new (...args: any[]) => T, callback: (error: Error | null, application: T) => void): void;
    getSessions(callback: (error: Error | null, sessions: CastSession[]) => void): void;
    join<T>(session: CastSession, receiver: new (...args: any[]) => T, callback: (error: Error | null, application: T) => void): void;
    close(): void;
    setVolume(options: { level?: number; muted?: boolean }, callback: (error?: Error, volume?: { level: number; muted: boolean }) => void): void;
    getVolume(callback: (error?: Error, volume?: { level: number; muted: boolean }) => void): void;
  }
  export class DefaultMediaReceiver extends EventEmitter {
    session: CastSession;
    close(): void;
    getStatus(callback: (error: Error | null, status?: CastStatus) => void): void;
    play(callback: (error?: Error) => void): void;
    pause(callback: (error?: Error) => void): void;
    stop(callback: (error?: Error) => void): void;
    setVolume(level?: number, mutedOrCallback?: boolean | ((error?: Error) => void), callback?: (error?: Error) => void): void;
    load(media: { contentId: string; contentType: string; streamType: string; metadata?: CastMediaMetadata }, options: { autoplay: boolean }, callback: (error?: Error) => void): void;
  }
}
