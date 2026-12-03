import { Client, DefaultMediaReceiver } from 'castv2-client';
export class CastDevice {
    config;
    log;
    createClient;
    client;
    receiver;
    connecting;
    stopped = false;
    retry;
    volumePoll;
    delay = 1000;
    statusListeners = new Set();
    activeSessionId;
    constructor(config, log, createClient = () => new Client()) {
        this.config = config;
        this.log = log;
        this.createClient = createClient;
    }
    async connect() {
        if (this.stopped || this.client)
            return;
        if (this.connecting)
            return this.connecting;
        this.connecting = new Promise((resolve) => {
            const client = this.createClient();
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
                this.log(`${this.config.name}: Cast connection error: ${describeError(err)}`);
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
                // Attach to an existing media session without launching the default receiver.
                // Launching it here takes over the Cast device and interrupts playback started elsewhere.
                client.getSessions((sessionError, sessions) => {
                    if (sessionError)
                        this.log(`${this.config.name}: couldn't query active Cast sessions: ${sessionError.message}`);
                    this.followActiveSession(client, sessions ?? []);
                    this.pollVolume(client);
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
    async load(url, contentType = 'audio/wav', metadata) {
        await this.connect();
        if (!this.client)
            throw new Error(`${this.config.name} is not connected`);
        await new Promise((resolve, reject) => this.client.launch(DefaultMediaReceiver, (err, receiver) => {
            if (err) {
                reject(err);
                return;
            }
            this.attachReceiver(receiver);
            const mediaMetadata = metadata && Object.values(metadata).some((value) => Boolean(value?.trim()))
                ? { type: 3, metadataType: 3, ...metadata }
                : undefined;
            receiver.load({ contentId: url, contentType, streamType: 'LIVE', ...(mediaMetadata ? { metadata: mediaMetadata } : {}) }, { autoplay: true }, (loadError) => loadError ? reject(loadError) : resolve());
        }));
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
    joinSession(client, session) {
        client.join(session, DefaultMediaReceiver, (error, receiver) => {
            if (error) {
                this.log(`${this.config.name}: couldn't attach to the active Cast media session: ${error.message}`);
                return;
            }
            if (this.stopped || this.client !== client) {
                receiver.close();
                return;
            }
            this.attachReceiver(receiver);
            this.activeSessionId = session.sessionId;
            this.log(`${this.config.name}: attached to active Cast media session (${session.appId})`);
        });
    }
    followActiveSession(client, sessions) {
        const session = sessions.find((candidate) => candidate.namespaces?.some((namespace) => namespace.name === 'urn:x-cast:com.google.cast.media'));
        if (!session) {
            if (this.activeSessionId) {
                this.receiver?.close();
                this.receiver = undefined;
                this.activeSessionId = undefined;
                this.statusListeners.forEach((listener) => listener({ playerState: 'IDLE' }));
            }
            return;
        }
        if (session.sessionId !== this.activeSessionId)
            this.joinSession(client, session);
    }
    attachReceiver(receiver) {
        this.receiver?.close();
        this.receiver = receiver;
        this.activeSessionId = receiver.session?.sessionId;
        receiver.on('status', (status) => this.statusListeners.forEach((listener) => listener(status)));
        receiver.once('close', () => { if (this.receiver === receiver) {
            this.receiver = undefined;
            this.activeSessionId = undefined;
        } });
        // Joining an app that was already playing does not reliably broadcast MEDIA_STATUS
        // to a newly connected sender. Request the snapshot so HomeKit can expose current
        // playback state and its play/pause controls immediately.
        receiver.getStatus((error, status) => {
            if (error) {
                this.log(`${this.config.name}: couldn't read the active Cast media status: ${error.message}`);
                return;
            }
            if (status && this.receiver === receiver)
                this.statusListeners.forEach((listener) => listener(status));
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
        const read = () => {
            client.getVolume((err, volume) => {
                if (!err && volume && this.client === client)
                    this.statusListeners.forEach((listener) => listener({ volume }));
            });
            client.getSessions((err, sessions) => {
                if (!err && this.client === client)
                    this.followActiveSession(client, sessions ?? []);
            });
        };
        read();
        this.volumePoll = setInterval(read, 3000);
    }
    cleanupClient(client) { if (this.client === client) {
        this.client = undefined;
        this.receiver?.close();
        this.receiver = undefined;
        this.activeSessionId = undefined;
    } try {
        client.close();
    }
    catch { /* already closed */ } }
}
function describeError(error) {
    const code = error.code;
    return error.message?.trim() || code || error.stack?.split('\n', 1)[0] || error.name || String(error);
}
//# sourceMappingURL=cast-device.js.map