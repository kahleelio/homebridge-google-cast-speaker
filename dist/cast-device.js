import { Client, DefaultMediaReceiver } from 'castv2-client';
export class CastDevice {
    config;
    log;
    client;
    receiver;
    connecting;
    stopped = false;
    retry;
    volumePoll;
    delay = 1000;
    statusListeners = new Set();
    constructor(config, log) {
        this.config = config;
        this.log = log;
    }
    async connect() {
        if (this.stopped || this.receiver)
            return;
        if (this.connecting)
            return this.connecting;
        this.connecting = new Promise((resolve) => {
            const client = new Client();
            this.client = client;
            let timedOut = false;
            const timeout = setTimeout(() => {
                timedOut = true;
                this.log(`${this.config.name}: Cast connection timed out`);
                this.cleanupClient(client);
                this.scheduleRetry();
                resolve();
            }, 10000);
            client.on('error', (err) => {
                clearTimeout(timeout);
                this.log(`${this.config.name}: Cast connection error: ${err.message}`);
                this.cleanupClient(client);
                this.scheduleRetry();
                resolve();
            });
            client.connect({ host: this.config.ip, port: this.config.port ?? 8009 }, () => {
                if (timedOut || this.stopped) {
                    this.cleanupClient(client);
                    resolve();
                    return;
                }
                clearTimeout(timeout);
                this.delay = 1000;
                client.launch(DefaultMediaReceiver, (err, receiver) => {
                    if (err) {
                        this.log(`${this.config.name}: receiver launch failed: ${err.message}`);
                        this.cleanupClient(client);
                        this.scheduleRetry();
                        resolve();
                        return;
                    }
                    this.receiver = receiver;
                    receiver.on('status', (status) => this.statusListeners.forEach((listener) => listener(status)));
                    this.pollVolume(client);
                    receiver.on('close', () => { this.receiver = undefined; this.cleanupClient(client); this.scheduleRetry(); });
                    resolve();
                });
            });
        }).finally(() => { this.connecting = undefined; });
        return this.connecting;
    }
    onStatus(listener) { this.statusListeners.add(listener); return () => this.statusListeners.delete(listener); }
    async play() { await this.withReceiver((r, done) => r.play(done)); }
    async pause() { await this.withReceiver((r, done) => r.pause(done)); }
    async stopPlayback() { await this.withReceiver((r, done) => r.stop(done)); }
    async setVolume(level) {
        await this.connect();
        if (!this.client)
            throw new Error(`${this.config.name} is not connected`);
        await new Promise((resolve, reject) => this.client.setVolume({ level: Math.max(0, Math.min(1, level)) }, (err) => err ? reject(err) : resolve()));
    }
    async setMuted(muted) {
        await this.connect();
        if (!this.client)
            throw new Error(`${this.config.name} is not connected`);
        await new Promise((resolve, reject) => this.client.setVolume({ muted }, (err) => err ? reject(err) : resolve()));
    }
    async load(url, contentType = 'audio/wav') {
        await this.withReceiver((r, done) => r.load({ contentId: url, contentType, streamType: 'LIVE' }, { autoplay: true }, done));
    }
    close() { this.stopped = true; if (this.retry)
        clearTimeout(this.retry); if (this.volumePoll)
        clearInterval(this.volumePoll); this.statusListeners.clear(); if (this.client)
        this.cleanupClient(this.client); this.receiver = undefined; }
    async withReceiver(action) {
        await this.connect();
        if (!this.receiver)
            throw new Error(`${this.config.name} is not connected`);
        await new Promise((resolve, reject) => {
            try {
                action(this.receiver, (err) => err ? reject(err) : resolve());
            }
            catch (err) {
                reject(err);
            }
        });
    }
    scheduleRetry() {
        if (this.stopped || this.retry)
            return;
        if (this.volumePoll)
            clearInterval(this.volumePoll);
        this.volumePoll = undefined;
        this.retry = setTimeout(() => { this.retry = undefined; void this.connect(); }, this.delay);
        this.delay = Math.min(this.delay * 2, 30000);
    }
    pollVolume(client) {
        if (this.volumePoll)
            clearInterval(this.volumePoll);
        const read = () => client.getVolume((err, volume) => {
            if (!err && volume && this.client === client)
                this.statusListeners.forEach((listener) => listener({ volume }));
        });
        read();
        this.volumePoll = setInterval(read, 3000);
    }
    cleanupClient(client) { if (this.client === client)
        this.client = undefined; try {
        client.close();
    }
    catch { /* already closed */ } }
}
//# sourceMappingURL=cast-device.js.map