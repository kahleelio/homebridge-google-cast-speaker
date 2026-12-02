import test from 'node:test';
import assert from 'node:assert/strict';
import { selectIPv4, stableId, stableMac } from './identity.js';
import { PcmHttpStream, waveHeader } from './audio-stream.js';

test('stable IDs are deterministic and normalized', () => {
  assert.equal(stableId('Kitchen Speaker'), stableId(' kitchen speaker '));
  assert.equal(stableId('Kitchen Speaker').length, 32);
  assert.notEqual(stableId('Kitchen Speaker'), stableId('Bedroom Speaker'));
});

test('AirPlay MAC is deterministic, locally administered, and unicast', () => {
  const mac = stableMac('kitchen-speaker');
  assert.equal(mac, stableMac('kitchen-speaker'));
  assert.match(mac, /^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/);
  const first = Number.parseInt(mac.slice(0, 2), 16);
  assert.equal(first & 2, 2);
  assert.equal(first & 1, 0);
});

test('IPv4 override rejects loopback and accepts an explicit LAN address', () => {
  assert.equal(selectIPv4('192.168.1.10'), '192.168.1.10');
  assert.throws(() => selectIPv4('127.0.0.1'), /Invalid LAN IPv4 override/);
  assert.throws(() => selectIPv4('not-an-ip'), /Invalid LAN IPv4 override/);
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
  const stream = new PcmHttpStream('127.0.0.1', (error) => { throw error; });
  await stream.listen();
  try {
    const audio = Buffer.from([1, 2, 3, 4]);
    stream.write(audio, 44100, 2);
    const response = await fetch(stream.url);
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const pieces: Uint8Array[] = [];
    let total = 0;
    while (total < 48) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pieces.push(chunk.value); total += chunk.value.length;
    }
    const combined = Buffer.concat(pieces.map((piece) => Buffer.from(piece)));
    assert.equal(combined.toString('ascii', 0, 4), 'RIFF');
    assert.deepEqual(combined.subarray(44, 48), audio);
    await reader.cancel();
  } finally {
    stream.close();
  }
});
