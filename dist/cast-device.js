import { Client, DefaultMediaReceiver } from 'castv2-client';
export class CastDevice {
    config;
    log;
    createClient;
    client;
    receiver;
    connecting;
    joining;
    stopped = false;
    retry;
    volumePoll;
    delay = 1000;
    statusListeners = new Set();
    activeSessionId;
    lastStatusKey = '';
    lastVolumeKey = '';
    lastRefreshError = '';
    constructor(config, log, createClient = () => new Client()) {
        this.config = config;
        this.log = log;
        this.createClient = createClient;
    }
    async connect() {
        if (this.stopped)
            throw new Error(`${this.config.name} Cast connection has been stopped`);
        if (this.connecting)
            return this.connecting;
        if (this.client)
            return;
        this.log(`${this.config.name}: connecting to Google Cast at ${this.config.ip}:${this.config.port ?? 8009}`, 'info');
        this.connecting = new Promise((resolve) => {
            const client = this.createClient();
            this.client = client;
            let timedOut = false;
            let settled = false;
            const timeout = setTimeout(() => {
                timedOut = true;
                const error = new Error(`${this.config.name}: Cast connection timed out`);
                this.log(error.message, 'warn');
                this.cleanupClient(client);
                this.scheduleRetry();
                if (!settled) {
                    settled = true;
                    resolve();
                }
            }, 10000);
            const handleError = (err) => {
                clearTimeout(timeout);
                if (this.client !== client)
                    return;
                this.log(`${this.config.name}: Cast connection error: ${describeError(err)}`, 'warn');
                this.cleanupClient(client);
                this.scheduleRetry();
                if (!settled) {
                    settled = true;
                    resolve();
                }
            };
            client.on('error', handleError);
            client.once('close', () => {
                if (this.client !== client)
                    return;
                this.log(`${this.config.name}: Cast connection closed`, 'warn');
                this.cleanupClient(client);
                this.scheduleRetry();
                if (!settled) {
                    settled = true;
                    resolve();
                }
            });
            client.connect({ host: this.config.ip, port: this.config.port ?? 8009 }, () => {
                if (timedOut || this.stopped || this.client !== client) {
                    this.cleanupClient(client);
                    return;
                }
                clearTimeout(timeout);
                settled = true;
                this.delay = 1000;
                this.log(`${this.config.name}: Cast connection established`, 'info');
                // Attach to an existing media session without launching the default receiver.
                // Launching it here takes over the Cast device and interrupts playback started elsewhere.
                this.pollVolume(client);
                void this.refreshSessions(client)
                    .catch((error) => this.reportRefreshError(error))
                    .finally(resolve);
            });
        }).finally(() => { this.connecting = undefined; });
        return this.connecting;
    }
    onStatus(listener) { this.statusListeners.add(listener); return () => this.statusListeners.delete(listener); }
    async play() { await this.withReceiver('play', (r, done) => r.play(done)); }
    async pause() { await this.withReceiver('pause', (r, done) => r.pause(done)); }
    async stopPlayback() { await this.withReceiver('stop', (r, done) => r.stop(done)); }
    async setVolume(level) {
        await this.connect();
        if (!this.client)
            throw new Error(`${this.config.name} is not connected`);
        const normalized = Math.max(0, Math.min(1, level));
        this.log(`${this.config.name}: sending Cast volume command (${Math.round(normalized * 100)}%)`, 'debug');
        await new Promise((resolve, reject) => this.client.setVolume({ level: normalized }, (err) => err ? reject(err) : resolve()));
    }
    async setMuted(muted) {
        await this.connect();
        if (!this.client)
            throw new Error(`${this.config.name} is not connected`);
        this.log(`${this.config.name}: sending Cast mute command (${muted ? 'muted' : 'unmuted'})`, 'debug');
        await new Promise((resolve, reject) => this.client.setVolume({ muted }, (err) => err ? reject(err) : resolve()));
    }
    async load(url, contentType = 'audio/wav', metadata) {
        await this.connect();
        if (!this.client)
            throw new Error(`${this.config.name} is not connected`);
        this.log(`${this.config.name}: loading ${contentType} stream on the Cast receiver${metadata?.title ? ` (${metadata.title})` : ''}`, 'info');
        await new Promise((resolve, reject) => this.client.launch(DefaultMediaReceiver, (err, receiver) => {
            if (err) {
                this.log(`${this.config.name}: unable to launch the Cast media receiver: ${describeError(err)}`, 'error');
                reject(err);
                return;
            }
            this.attachReceiver(receiver);
            const mediaMetadata = metadata && Object.values(metadata).some((value) => Boolean(value?.trim()))
                ? { type: 3, metadataType: 3, ...metadata }
                : undefined;
            receiver.load({ contentId: url, contentType, streamType: 'LIVE', ...(mediaMetadata ? { metadata: mediaMetadata } : {}) }, { autoplay: true }, (loadError) => {
                if (loadError) {
                    this.log(`${this.config.name}: Cast media LOAD failed: ${describeError(loadError)}`, 'error');
                    reject(loadError);
                }
                else {
                    this.log(`${this.config.name}: Cast accepted the media LOAD`, 'info');
                    resolve();
                }
            });
        }));
    }
    close() {
        this.stopped = true;
        if (this.retry)
            clearTimeout(this.retry);
        if (this.volumePoll)
            clearInterval(this.volumePoll);
        this.statusListeners.clear();
        if (this.client)
            this.cleanupClient(this.client);
        this.receiver = undefined;
        this.log(`${this.config.name}: Cast connection stopped and listeners cleared`, 'info');
    }
    async withReceiver(operation, action) {
        await this.connect();
        const client = this.client;
        if (!client)
            throw new Error(`${this.config.name} is not connected`);
        // Refresh on demand instead of making HomeKit play/pause depend on the next polling tick.
        // This matters when a Cast app starts after Homebridge or immediately before a Home app tap.
        try {
            await this.refreshSessions(client);
        }
        catch (error) {
            if (!this.receiver)
                throw error;
            this.log(`${this.config.name}: using the attached Cast session after a status refresh failed: ${describeError(error instanceof Error ? error : new Error(String(error)))}`, 'warn');
        }
        if (!this.receiver) {
            this.log(`${this.config.name}: cannot ${operation}; no active Cast media session is available`, 'warn');
            throw new Error(`${this.config.name} has no active Cast media session`);
        }
        this.log(`${this.config.name}: sending Cast ${operation} command`, 'debug');
        await new Promise((resolve, reject) => {
            try {
                action(this.receiver, (err) => {
                    if (err) {
                        this.log(`${this.config.name}: Cast ${operation} command failed: ${describeError(err)}`, 'warn');
                        reject(err);
                    }
                    else {
                        this.log(`${this.config.name}: Cast ${operation} command completed`, 'debug');
                        resolve();
                    }
                });
            }
            catch (err) {
                this.log(`${this.config.name}: Cast ${operation} command failed: ${describeError(err)}`, 'warn');
                reject(err);
            }
        });
    }
    joinSession(client, session) {
        if (this.activeSessionId === session.sessionId && this.receiver)
            return Promise.resolve();
        if (this.joining?.sessionId === session.sessionId)
            return this.joining.promise;
        const promise = new Promise((resolve, reject) => {
            client.join(session, DefaultMediaReceiver, (error, receiver) => {
                if (error) {
                    this.log(`${this.config.name}: couldn't attach to the active Cast media session: ${describeError(error)}`, 'warn');
                    reject(error);
                    return;
                }
                if (this.stopped || this.client !== client) {
                    receiver.close();
                    resolve();
                    return;
                }
                this.attachReceiver(receiver);
                this.activeSessionId = session.sessionId;
                this.log(`${this.config.name}: attached to active Cast media session (${session.appId})`, 'info');
                resolve();
            });
        });
        this.joining = { sessionId: session.sessionId, promise };
        void promise.then(() => { if (this.joining?.promise === promise)
            this.joining = undefined; }, () => { if (this.joining?.promise === promise)
            this.joining = undefined; });
        return promise;
    }
    async refreshSessions(client) {
        if (this.client !== client)
            return;
        const sessions = await new Promise((resolve, reject) => {
            let finished = false;
            const timer = setTimeout(() => {
                if (finished)
                    return;
                finished = true;
                reject(new Error('Timed out reading Cast receiver sessions'));
            }, 5000);
            client.getSessions((error, result) => {
                if (finished)
                    return;
                finished = true;
                clearTimeout(timer);
                if (error)
                    reject(error);
                else
                    resolve(result ?? []);
            });
        });
        this.lastRefreshError = '';
        await this.followActiveSession(client, sessions);
    }
    async followActiveSession(client, sessions) {
        if (this.client !== client)
            return;
        const session = sessions.find((candidate) => candidate.namespaces?.some((namespace) => namespace.name === 'urn:x-cast:com.google.cast.media'));
        if (!session) {
            if (this.activeSessionId) {
                this.log(`${this.config.name}: active Cast media session ended`, 'info');
                this.receiver?.close();
                this.receiver = undefined;
                this.activeSessionId = undefined;
                this.publishStatus({ playerState: 'IDLE' });
            }
            return;
        }
        await this.joinSession(client, session);
    }
    attachReceiver(receiver) {
        this.receiver?.close();
        this.receiver = receiver;
        this.activeSessionId = receiver.session?.sessionId;
        receiver.on('status', (status) => this.publishStatus(status));
        receiver.once('close', () => {
            if (this.receiver === receiver) {
                this.log(`${this.config.name}: Cast media receiver connection closed`, 'debug');
                this.receiver = undefined;
                this.activeSessionId = undefined;
                this.publishStatus({ playerState: 'IDLE' });
            }
        });
        // Joining an app that was already playing does not reliably broadcast MEDIA_STATUS
        // to a newly connected sender. Request the snapshot so HomeKit can expose current
        // playback state and its play/pause controls immediately.
        receiver.getStatus((error, status) => {
            if (error) {
                this.log(`${this.config.name}: couldn't read the active Cast media status: ${describeError(error)}`, 'warn');
                return;
            }
            if (status && this.receiver === receiver)
                this.publishStatus(status);
        });
    }
    scheduleRetry() {
        if (this.stopped || this.retry)
            return;
        if (this.volumePoll)
            clearInterval(this.volumePoll);
        this.volumePoll = undefined;
        const delay = this.delay;
        this.log(`${this.config.name}: retrying Cast connection in ${Math.round(delay / 1000)}s`, 'warn');
        this.retry = setTimeout(() => { this.retry = undefined; void this.connect().catch((error) => this.log(`${this.config.name}: Cast reconnect attempt failed: ${describeError(error)}`, 'warn')); }, delay);
        this.delay = Math.min(this.delay * 2, 30000);
    }
    pollVolume(client) {
        if (this.volumePoll)
            clearInterval(this.volumePoll);
        const read = () => {
            client.getVolume((err, volume) => {
                if (!err && volume && this.client === client) {
                    const key = `${volume.level ?? ''}:${volume.muted ?? ''}`;
                    if (key !== this.lastVolumeKey) {
                        this.lastVolumeKey = key;
                        this.log(`${this.config.name}: Cast volume changed${typeof volume.level === 'number' ? ` to ${Math.round(volume.level * 100)}%` : ''}${typeof volume.muted === 'boolean' ? `; mute ${volume.muted ? 'on' : 'off'}` : ''}`, 'info');
                    }
                    this.statusListeners.forEach((listener) => listener({ volume }));
                }
                else if (err && this.client === client) {
                    this.log(`${this.config.name}: failed to read Cast volume: ${describeError(err)}`, 'debug');
                }
            });
            void this.refreshSessions(client).catch((error) => { if (this.client === client)
                this.reportRefreshError(error); });
        };
        read();
        this.volumePoll = setInterval(read, 3000);
    }
    cleanupClient(client) {
        if (this.client === client) {
            const hadMediaSession = Boolean(this.receiver || this.activeSessionId);
            this.client = undefined;
            this.receiver?.close();
            this.receiver = undefined;
            this.activeSessionId = undefined;
            this.log(`${this.config.name}: Cast client disconnected`, this.stopped ? 'info' : 'warn');
            if (hadMediaSession)
                this.publishStatus({ playerState: 'IDLE' });
        }
        try {
            client.close();
        }
        catch { /* already closed */ }
    }
    reportRefreshError(error) {
        const message = describeError(error);
        if (message === this.lastRefreshError)
            return;
        this.lastRefreshError = message;
        this.log(`${this.config.name}: couldn't refresh Cast media sessions: ${message}`, 'warn');
    }
    publishStatus(status) {
        const metadata = status.media?.metadata;
        const statusKey = [status.playerState ?? '', status.media?.contentId ?? '', metadata?.title ?? '', metadata?.artist ?? ''].join('|');
        if (statusKey !== this.lastStatusKey) {
            this.lastStatusKey = statusKey;
            if (status.playerState)
                this.log(`${this.config.name}: Cast playback state is ${status.playerState.toLowerCase()}${status.idleReason ? ` (${status.idleReason})` : ''}`, 'info');
            if (metadata?.title || metadata?.artist)
                this.log(`${this.config.name}: Cast track${metadata.title ? `: ${metadata.title}` : ''}${metadata.artist ? ` — ${metadata.artist}` : ''}`, 'debug');
        }
        this.statusListeners.forEach((listener) => listener(status));
    }
}
function describeError(error) {
    if (!(error instanceof Error))
        return String(error);
    const code = error.code;
    return error.message?.trim() || code || error.stack?.split('\n', 1)[0] || error.name || String(error);
}
//# sourceMappingURL=cast-device.js.map