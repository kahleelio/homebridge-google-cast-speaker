import { createServer } from 'node:http';
const MAX_BUFFER_BYTES = 384_000; // two seconds of 48 kHz, stereo, 16-bit PCM
const MAX_CLIENT_BACKLOG = 1_000_000;
export class PcmHttpStream {
    address;
    onError;
    log;
    server;
    clients = new Set();
    pending = [];
    pendingBytes = 0;
    port;
    format;
    bufferOverflowReported = false;
    failed = false;
    constructor(address, onError, log = () => undefined) {
        this.address = address;
        this.onError = onError;
        this.log = log;
        this.server = createServer((request, response) => {
            if (request.method !== 'GET' || request.url !== '/audio.wav' || !this.format) {
                this.log(`Rejected HTTP audio request (${request.method ?? 'unknown'} ${request.url ?? '/'})`, 'debug');
                response.writeHead(404).end();
                return;
            }
            response.writeHead(200, { 'Content-Type': 'audio/wav', 'Transfer-Encoding': 'chunked', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
            response.write(waveHeader(this.format.rate, this.format.channels));
            this.clients.add(response);
            this.log(`Google Cast opened the local AirPlay audio stream (${this.clients.size} active stream client${this.clients.size === 1 ? '' : 's'})`, 'info');
            response.on('close', () => {
                this.clients.delete(response);
                this.log(`Google Cast closed the local AirPlay audio stream (${this.clients.size} active stream client${this.clients.size === 1 ? '' : 's'})`, 'info');
            });
            for (const chunk of this.pending)
                response.write(chunk);
            this.pending.length = 0;
            this.pendingBytes = 0;
        });
        this.server.on('error', onError);
    }
    async listen() {
        await new Promise((resolve, reject) => {
            this.server.once('error', reject);
            this.server.listen(0, this.address, () => {
                this.server.removeListener('error', reject);
                const addr = this.server.address();
                if (addr && typeof addr !== 'string')
                    this.port = addr.port;
                this.log(`Local PCM HTTP audio server listening at ${this.url}`, 'info');
                resolve();
            });
        });
    }
    get url() {
        if (!this.port)
            throw new Error('PCM HTTP stream has not started');
        return `http://${this.address}:${this.port}/audio.wav`;
    }
    write(data, sampleRate, channels) {
        if (this.failed)
            return;
        if (!this.format)
            this.format = { rate: sampleRate, channels };
        if (this.format.rate !== sampleRate || this.format.channels !== channels) {
            this.failed = true;
            this.onError(new Error('AirPlay PCM format changed during a live stream'));
            return;
        }
        if (this.clients.size === 0) {
            this.pending.push(Buffer.from(data));
            this.pendingBytes += data.length;
            if (this.pendingBytes > MAX_BUFFER_BYTES && !this.bufferOverflowReported) {
                this.bufferOverflowReported = true;
                this.failed = true;
                this.pending.length = 0;
                this.pendingBytes = 0;
                this.onError(new Error('PCM prebuffer exceeded two seconds before Cast connected; the audio session cannot be forwarded safely'));
            }
            return;
        }
        for (const client of this.clients) {
            if (client.writableLength > MAX_CLIENT_BACKLOG) {
                this.failed = true;
                client.destroy(new Error('Cast audio client is not consuming the stream'));
                this.onError(new Error('Cast HTTP audio client fell behind; stopped the AirPlay audio stream to avoid unbounded buffering'));
                return;
            }
            client.write(data);
        }
    }
    reset() {
        for (const client of this.clients)
            client.end();
        this.clients.clear();
        this.pending.length = 0;
        this.pendingBytes = 0;
        this.format = undefined;
        this.bufferOverflowReported = false;
        this.failed = false;
    }
    close() {
        for (const client of this.clients)
            client.end();
        this.clients.clear();
        this.pending.length = 0;
        this.pendingBytes = 0;
        if (this.server.listening) {
            this.server.close((error) => {
                if (error)
                    this.onError(error);
                else
                    this.log('Local PCM HTTP audio server closed', 'info');
            });
        }
    }
}
export function waveHeader(sampleRate, channels) {
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(0x7fffffff, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * channels * 2, 28);
    header.writeUInt16LE(channels * 2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(0x7fffffff, 40);
    return header;
}
//# sourceMappingURL=audio-stream.js.map