import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CastDevice } from './cast-device.js';
class FakeMediaReceiver extends EventEmitter {
    session;
    loaded;
    constructor(session, loaded = () => undefined) {
        super();
        this.session = session;
        this.loaded = loaded;
    }
    close() { this.emit('close'); }
    getStatus(callback) { callback(null, { playerState: 'PLAYING' }); }
    load(media, _options, callback) { this.loaded(media); callback(); }
    play(callback) { callback(); }
    pause(callback) { callback(); }
    stop(callback) { callback(); }
}
test('Cast connection joins existing media without launching or interrupting the app', async () => {
    const session = { appId: 'music-app', sessionId: 'existing-session', transportId: 'receiver-1', namespaces: [{ name: 'urn:x-cast:com.google.cast.media' }] };
    let loadedMetadata;
    const receiver = new FakeMediaReceiver(session, (media) => { loadedMetadata = media.metadata; });
    const statuses = [];
    let launches = 0;
    let joins = 0;
    const client = Object.assign(new EventEmitter(), {
        connect: (_options, callback) => callback(),
        getSessions: (callback) => callback(null, [session]),
        join: (_session, _type, callback) => { joins++; callback(null, receiver); },
        launch: (_type, callback) => { launches++; callback(null, receiver); },
        getVolume: (callback) => callback(null, { level: 0.4, muted: false }),
        setVolume: (_volume, callback) => callback(),
        close: () => undefined,
    });
    const device = new CastDevice({ name: 'Speaker', ip: '192.0.2.20' }, () => undefined, () => client);
    device.onStatus((status) => { if (status.playerState)
        statuses.push(status.playerState); });
    try {
        await device.connect();
        assert.equal(launches, 0);
        assert.equal(joins, 1);
        assert.deepEqual(statuses, ['PLAYING'], 'joining an active app reads its current playback state');
        await device.load('http://192.0.2.1:1234/audio.wav', 'audio/wav', { title: 'A song', artist: 'An artist', albumName: 'An album' });
        assert.equal(launches, 1);
        assert.deepEqual(loadedMetadata, { type: 3, metadataType: 3, title: 'A song', artist: 'An artist', albumName: 'An album' });
    }
    finally {
        device.close();
    }
});
//# sourceMappingURL=cast-device.test.js.map