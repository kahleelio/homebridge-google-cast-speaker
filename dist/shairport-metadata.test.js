import test from 'node:test';
import assert from 'node:assert/strict';
import { AirPlaySessionGate, parseShairportMetadata, playbackEventForMetadata, textFieldForMetadata } from './shairport-metadata.js';
function packet(type, code, value = '') {
    return Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(code, 'ascii'), Buffer.from(value)]);
}
test('Shairport UDP metadata parser separates the documented type, code, and payload', () => {
    assert.deepEqual(parseShairportMetadata(packet('core', 'minm', 'A song')), { type: 'core', code: 'minm', value: 'A song' });
    assert.equal(parseShairportMetadata(Buffer.from('short')), undefined);
});
test('Shairport play events distinguish active audio from idle PCM output', () => {
    assert.equal(playbackEventForMetadata({ type: 'ssnc', code: 'pbeg', value: '' }), 'start');
    assert.equal(playbackEventForMetadata({ type: 'ssnc', code: 'paus', value: '' }), 'pause');
    assert.equal(playbackEventForMetadata({ type: 'ssnc', code: 'prsm', value: '' }), 'resume');
    assert.equal(playbackEventForMetadata({ type: 'ssnc', code: 'pend', value: '' }), 'stop');
    assert.equal(playbackEventForMetadata({ type: 'core', code: 'minm', value: 'Track' }), undefined);
    assert.equal(playbackEventForMetadata({ type: 'ssnc', code: 'arst', value: '0/0/0' }), undefined);
});
test('PCM forwarding gate stays idle until a real play event and closes on pause and stop', () => {
    const gate = new AirPlaySessionGate();
    assert.equal(gate.isActive, false);
    assert.equal(gate.current, 'idle');
    gate.apply('start');
    assert.equal(gate.isActive, true);
    gate.apply('pause');
    assert.equal(gate.isActive, false);
    assert.equal(gate.isPaused, true);
    gate.apply('resume');
    assert.equal(gate.isActive, true);
    gate.apply('stop');
    assert.equal(gate.isActive, false);
    assert.equal(gate.current, 'idle');
});
test('track title, artist, and album are mapped from Shairport source metadata', () => {
    assert.equal(textFieldForMetadata({ type: 'core', code: 'minm', value: 'Track' }), 'title');
    assert.equal(textFieldForMetadata({ type: 'core', code: 'asar', value: 'Artist' }), 'artist');
    assert.equal(textFieldForMetadata({ type: 'core', code: 'asal', value: 'Album' }), 'album');
    assert.equal(textFieldForMetadata({ type: 'ssnc', code: 'snam', value: 'iPhone' }), undefined);
});
//# sourceMappingURL=shairport-metadata.test.js.map