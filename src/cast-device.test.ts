import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CastDevice } from './cast-device.js';
import type { CastSession, Client, DefaultMediaReceiver } from 'castv2-client';

class FakeMediaReceiver extends EventEmitter {
  constructor(readonly session: CastSession, private readonly loaded: (contentId: string) => void = () => undefined) { super(); }
  close(): void { this.emit('close'); }
  load(media: { contentId: string }, _options: { autoplay: boolean }, callback: (error?: Error) => void): void { this.loaded(media.contentId); callback(); }
  play(callback: (error?: Error) => void): void { callback(); }
  pause(callback: (error?: Error) => void): void { callback(); }
  stop(callback: (error?: Error) => void): void { callback(); }
}

test('Cast connection joins existing media without launching or interrupting the app', async () => {
  const session: CastSession = { appId: 'music-app', sessionId: 'existing-session', transportId: 'receiver-1', namespaces: [{ name: 'urn:x-cast:com.google.cast.media' }] };
  const receiver = new FakeMediaReceiver(session);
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
  try {
    await device.connect();
    assert.equal(launches, 0);
    assert.equal(joins, 1);
    await device.load('http://192.0.2.1:1234/audio.wav');
    assert.equal(launches, 1);
  } finally {
    device.close();
  }
});
