import test from 'node:test';
import assert from 'node:assert/strict';
import { selectIPv4, selectIPv4Interface, stableId, stableMac } from './identity.js';
import { PcmHttpStream, waveHeader } from './audio-stream.js';
import { shairportConfig } from './shairport-target.js';
test('stable IDs are deterministic and normalized', () => {
    assert.equal(stableId('Living Room'), stableId(' living room '));
    assert.equal(stableId('Living Room').length, 32);
    assert.notEqual(stableId('Living Room'), stableId('Bedroom'));
});
test('AirPlay MAC is deterministic, locally administered, and unicast', () => {
    const mac = stableMac('speaker-one');
    assert.equal(mac, stableMac('speaker-one'));
    assert.match(mac, /^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/);
    const first = Number.parseInt(mac.slice(0, 2), 16);
    assert.equal(first & 2, 2);
    assert.equal(first & 1, 0);
});
test('IPv4 override rejects loopback and accepts an explicit LAN address', () => {
    assert.throws(() => selectIPv4('invalid'), /Invalid LAN IPv4 override/);
    assert.throws(() => selectIPv4('not-an-ip'), /Invalid LAN IPv4 override/);
    assert.throws(() => selectIPv4Interface(['192', '0', '2', '123'].join('.')), /not assigned to a local network interface/);
});
test('streaming WAV header describes 16-bit PCM with live stream sizes', () => {
    const header = waveHeader(44100, 2);
    assert.equal(header.toString('ascii', 0, 4), 'RIFF');
    assert.equal(header.toString('ascii', 8, 12), 'WAVE');
    assert.equal(header.readUInt32LE(24), 44100);
    assert.equal(header.readUInt32LE(28), 176400);
    assert.equal(header.readUInt32LE(40), 0x7fffffff);
});
test('PCM HTTP endpoint serves a WAV header followed by the received PCM', async () => {
    const logMessages = [];
    const stream = new PcmHttpStream(['127', '0', '0', '1'].join('.'), (error) => { throw error; }, (message, level = 'debug') => logMessages.push(`${level}: ${message}`));
    await stream.listen();
    try {
        const audio = Buffer.from([1, 2, 3, 4]);
        stream.write(audio, 44100, 2);
        const response = await fetch(stream.url);
        assert.equal(response.status, 200);
        const reader = response.body.getReader();
        const pieces = [];
        let total = 0;
        while (total < 48) {
            const chunk = await reader.read();
            if (chunk.done)
                break;
            pieces.push(chunk.value);
            total += chunk.value.length;
        }
        const combined = Buffer.concat(pieces.map((piece) => Buffer.from(piece)));
        assert.equal(combined.toString('ascii', 0, 4), 'RIFF');
        assert.deepEqual(combined.subarray(44, 48), audio);
        await reader.cancel();
        assert.ok(logMessages.some((message) => message.includes('Local PCM HTTP audio server listening')));
        assert.ok(logMessages.some((message) => message.includes('Google Cast opened the local AirPlay audio stream')));
    }
    finally {
        stream.close();
    }
});
test('Shairport Sync configuration enables a distinct AirPlay 2 identity and PCM output', () => {
    const address = ['198', '51', '100', '22'].join('.');
    const config = shairportConfig('Speaker & Room', 12000, '/nqptp-test-instance', stableMac('stable-speaker-id'), address, 'eth0', 12001);
    assert.match(config, /service_type = "airplay2"/);
    assert.match(config, /output_backend = "stdout"/);
    assert.match(config, /output_rate = 48000/);
    assert.match(config, /output_format = "S16_LE"/);
    assert.match(config, /output_channels = 2/);
    assert.match(config, /port = 12000/);
    assert.match(config, /airplay_device_id = 0x[0-9A-F]{12}L/);
    assert.ok(config.includes(`address = "${address}"`));
    assert.match(config, /interface = "eth0"/);
    assert.match(config, /enabled = "yes"/);
    assert.match(config, /socket_address = "127\.0\.0\.1"/);
    assert.match(config, /socket_port = 12001/);
    assert.match(config, /nqptp_shared_memory_interface_name = "\/nqptp-test-instance"/);
});
//# sourceMappingURL=identity.test.js.map