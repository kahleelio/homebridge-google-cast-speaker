import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CastDevice } from './cast-device.js';
import type { CastMediaMetadata, CastSession, Client, DefaultMediaReceiver } from 'castv2-client';

class FakeMediaReceiver extends EventEmitter {
  constructor(readonly session: CastSession, private readonly loaded: (media: { contentId: string; metadata?: CastMediaMetadata }) => void = () => undefined) { super(); }
  close(): void { this.emit('close'); }
  getStatus(callback: (error: null, status: { playerState: string }) => void): void { callback(null, { playerState: 'PLAYING' }); }
  load(media: { contentId: string; metadata?: CastMediaMetadata }, _options: { autoplay: boolean }, callback: (error?: Error) => void): void { this.loaded(media); callback(); }
  play(callback: (error?: Error) => void): void { callback(); }
  pause(callback: (error?: Error) => void): void { callback(); }
  stop(callback: (error?: Error) => void): void { callback(); }
}

test('Cast connection joins existing media without launching or interrupting the app', async () => {
  const session: CastSession = { appId: 'music-app', sessionId: 'existing-session', transportId: 'receiver-1', namespaces: [{ name: 'urn:x-cast:com.google.cast.media' }] };
  let loadedMetadata: CastMediaMetadata | undefined;
  const receiver = new FakeMediaReceiver(session, (media) => { loadedMetadata = media.metadata; });
  const statuses: string[] = [];
  let launches = 0;
  let joins = 0;
  const client = Object.assign(new EventEmitter(), {
    connect: (_options: unknown, callback: () => void) => callback(),
    getSessions: (callback: (error: null, sessions: CastSession[]) => void) => callback(null, [session]),
    join: (_session: CastSession, _type: typeof DefaultMediaReceiver, callback: (error: null, app: FakeMediaReceiver) => void) => { joins++; callback(null, receiver); },
    launch: (_type: typeof DefaultMediaReceiver, callback: (error: null, app: FakeMediaReceiver) => void) => { launches++; callback(null, receiver); },
    getVolume: (callback: (error: null, volume: { level: number; muted: boolean }) => void) => callback(null, { level: 0.4, muted: false }),
    setVolume: (_volume: unknown, callback: (error?: Error) => void) => callback(),
    close: () => undefined,
  }) as unknown as InstanceType<typeof Client>;
  const device = new CastDevice({ name: 'Speaker', ip: '192.0.2.20' }, () => undefined, () => client);
  device.onStatus((status) => { if (status.playerState) statuses.push(status.playerState); });
  try {
    await device.connect();
    assert.equal(launches, 0);
    assert.equal(joins, 1);
    assert.deepEqual(statuses, ['PLAYING'], 'joining an active app reads its current playback state');
    await device.load('http://192.0.2.1:1234/audio.wav', 'audio/wav', { title: 'A song', artist: 'An artist', albumName: 'An album' });
    assert.equal(launches, 1);
    assert.deepEqual(loadedMetadata, { type: 3, metadataType: 3, title: 'A song', artist: 'An artist', albumName: 'An album' });
  } finally {
    device.close();
  }
});
