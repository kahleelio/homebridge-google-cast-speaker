import test from 'node:test';
import assert from 'node:assert/strict';
import { speakerConfigFromCastRecord } from './cast-discovery.js';
test('Cast discovery uses friendly name and stable id from TXT metadata', () => {
    assert.deepEqual(speakerConfigFromCastRecord({
        name: 'Google-Home-Mini-long-device-id',
        addresses: ['fe80::1', '192.0.2.10'],
        port: 8009,
        txt: { fn: 'Kitchen Speaker', id: 'stable-cast-id' },
    }), {
        name: 'Kitchen Speaker', ip: '192.0.2.10', port: 8009, id: 'stable-cast-id',
    });
});
test('Cast discovery falls back to instance name when TXT metadata is missing', () => {
    assert.deepEqual(speakerConfigFromCastRecord({
        name: 'Cast-Instance', addresses: ['192.0.2.11'], port: 8009,
    }), { name: 'Cast Instance', ip: '192.0.2.11', port: 8009, id: 'Cast-Instance' });
});
test('Cast discovery ignores records without IPv4 addresses', () => {
    assert.equal(speakerConfigFromCastRecord({ name: 'Cast-Instance', addresses: ['fe80::1'], port: 8009 }), undefined);
});
test('Cast discovery always supplies a non-empty readable fallback name', () => {
    assert.deepEqual(speakerConfigFromCastRecord({
        name: '', addresses: ['192.0.2.12'], port: 8009, txt: { id: 'a1b2c3d4', md: 'Google-Home-Mini' },
    }), { name: 'Google Home Mini c3d4', ip: '192.0.2.12', port: 8009, id: 'a1b2c3d4' });
});
//# sourceMappingURL=cast-discovery.test.js.map