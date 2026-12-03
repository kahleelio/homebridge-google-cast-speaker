import { Client, DefaultMediaReceiver, type CastMediaMetadata, type CastSession } from 'castv2-client';
import type { CastStatus, SpeakerConfig } from './types.js';

export class CastDevice {
  private client?: InstanceType<typeof Client>;
  private receiver?: InstanceType<typeof DefaultMediaReceiver>;
  private connecting?: Promise<void>;
  private stopped = false;
  private retry?: NodeJS.Timeout;
  private volumePoll?: NodeJS.Timeout;
  private delay = 1000;
  private readonly statusListeners = new Set<(status: CastStatus) => void>();
  private activeSessionId?: string;

  constructor(
    readonly config: SpeakerConfig,
    private readonly log: (message: string) => void,
    private readonly createClient: () => InstanceType<typeof Client> = () => new Client(),
  ) {}

  async connect(): Promise<void> {
    if (this.stopped || this.client) return;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<void>((resolve) => {
      const client = this.createClient();
      this.client = client;
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        this.log(`${this.config.name}: Cast connection timed out`);
        this.cleanupClient(client); this.scheduleRetry(); resolve();
      }, 10000);
      client.on('error', (err: Error) => {
        clearTimeout(timeout); this.log(`${this.config.name}: Cast connection error: ${describeError(err)}`);
        this.cleanupClient(client); this.scheduleRetry(); resolve();
      });
      client.connect({ host: this.config.ip, port: this.config.port ?? 8009 }, () => {
        if (timedOut || this.stopped) { this.cleanupClient(client); resolve(); return; }
        clearTimeout(timeout); this.delay = 1000;
        // Attach to an existing media session without launching the default receiver.
        // Launching it here takes over the Cast device and interrupts playback started elsewhere.
        client.getSessions((sessionError: Error | null, sessions: CastSession[]) => {
          if (sessionError) this.log(`${this.config.name}: couldn't query active Cast sessions: ${sessionError.message}`);
          this.followActiveSession(client, sessions ?? []);
          this.pollVolume(client);
          resolve();
        });
      });
    }).finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  onStatus(listener: (status: CastStatus) => void): () => void { this.statusListeners.add(listener); return () => this.statusListeners.delete(listener); }
  async play(): Promise<void> { await this.withReceiver((r, done) => r.play(done)); }
  async pause(): Promise<void> { await this.withReceiver((r, done) => r.pause(done)); }
  async stopPlayback(): Promise<void> { await this.withReceiver((r, done) => r.stop(done)); }
  async setVolume(level: number): Promise<void> {
    await this.connect();
    if (!this.client) throw new Error(`${this.config.name} is not connected`);
    await new Promise<void>((resolve, reject) => this.client!.setVolume({ level: Math.max(0, Math.min(1, level)) }, (err?: Error) => err ? reject(err) : resolve()));
  }
  async setMuted(muted: boolean): Promise<void> {
    await this.connect();
    if (!this.client) throw new Error(`${this.config.name} is not connected`);
    await new Promise<void>((resolve, reject) => this.client!.setVolume({ muted }, (err?: Error) => err ? reject(err) : resolve()));
  }

  async load(url: string, contentType = 'audio/wav', metadata?: Pick<CastMediaMetadata, 'title' | 'artist' | 'albumName'>): Promise<void> {
    await this.connect();
    if (!this.client) throw new Error(`${this.config.name} is not connected`);
    await new Promise<void>((resolve, reject) => this.client!.launch(DefaultMediaReceiver, (err: Error | null, receiver: InstanceType<typeof DefaultMediaReceiver>) => {
      if (err) { reject(err); return; }
      this.attachReceiver(receiver);
      const mediaMetadata = metadata && Object.values(metadata).some((value) => Boolean(value?.trim()))
        ? { type: 3, metadataType: 3, ...metadata }
        : undefined;
      receiver.load({ contentId: url, contentType, streamType: 'LIVE', ...(mediaMetadata ? { metadata: mediaMetadata } : {}) }, { autoplay: true }, (loadError?: Error) => loadError ? reject(loadError) : resolve());
    }));
  }

  close(): void { this.stopped = true; if (this.retry) clearTimeout(this.retry); if (this.volumePoll) clearInterval(this.volumePoll); this.statusListeners.clear(); if (this.client) this.cleanupClient(this.client); this.receiver = undefined; }
  private async withReceiver(action: (receiver: InstanceType<typeof DefaultMediaReceiver>, callback: (error?: Error) => void) => void): Promise<void> {
    await this.connect();
    if (!this.receiver) throw new Error(`${this.config.name} is not connected`);
    await new Promise<void>((resolve, reject) => {
      try { action(this.receiver!, (err) => err ? reject(err) : resolve()); } catch (err) { reject(err); }
    });
  }
  private joinSession(client: InstanceType<typeof Client>, session: CastSession): void {
    client.join(session, DefaultMediaReceiver, (error: Error | null, receiver: InstanceType<typeof DefaultMediaReceiver>) => {
      if (error) { this.log(`${this.config.name}: couldn't attach to the active Cast media session: ${error.message}`); return; }
      if (this.stopped || this.client !== client) { receiver.close(); return; }
      this.attachReceiver(receiver);
      this.activeSessionId = session.sessionId;
      this.log(`${this.config.name}: attached to active Cast media session (${session.appId})`);
    });
  }
  private followActiveSession(client: InstanceType<typeof Client>, sessions: CastSession[]): void {
    const session = sessions.find((candidate) => candidate.namespaces?.some((namespace) => namespace.name === 'urn:x-cast:com.google.cast.media'));
    if (!session) {
      if (this.activeSessionId) {
        this.receiver?.close(); this.receiver = undefined; this.activeSessionId = undefined;
        this.statusListeners.forEach((listener) => listener({ playerState: 'IDLE' }));
      }
      return;
    }
    if (session.sessionId !== this.activeSessionId) this.joinSession(client, session);
  }
  private attachReceiver(receiver: InstanceType<typeof DefaultMediaReceiver>): void {
    this.receiver?.close();
    this.receiver = receiver;
    this.activeSessionId = receiver.session?.sessionId;
    receiver.on('status', (status: CastStatus) => this.statusListeners.forEach((listener) => listener(status)));
    receiver.once('close', () => { if (this.receiver === receiver) { this.receiver = undefined; this.activeSessionId = undefined; } });
    // Joining an app that was already playing does not reliably broadcast MEDIA_STATUS
    // to a newly connected sender. Request the snapshot so HomeKit can expose current
    // playback state and its play/pause controls immediately.
    receiver.getStatus((error, status) => {
      if (error) {
        this.log(`${this.config.name}: couldn't read the active Cast media status: ${error.message}`);
        return;
      }
      if (status && this.receiver === receiver) this.statusListeners.forEach((listener) => listener(status));
    });
  }
  private scheduleRetry(): void {
    if (this.stopped || this.retry) return;
    if (this.volumePoll) clearInterval(this.volumePoll);
    this.volumePoll = undefined;
    this.retry = setTimeout(() => { this.retry = undefined; void this.connect(); }, this.delay);
    this.delay = Math.min(this.delay * 2, 30000);
  }
  private pollVolume(client: InstanceType<typeof Client>): void {
    if (this.volumePoll) clearInterval(this.volumePoll);
    const read = (): void => {
      client.getVolume((err, volume) => {
        if (!err && volume && this.client === client) this.statusListeners.forEach((listener) => listener({ volume }));
      });
      client.getSessions((err, sessions) => {
        if (!err && this.client === client) this.followActiveSession(client, sessions ?? []);
      });
    };
    read();
    this.volumePoll = setInterval(read, 3000);
  }
  private cleanupClient(client: InstanceType<typeof Client>): void { if (this.client === client) { this.client = undefined; this.receiver?.close(); this.receiver = undefined; this.activeSessionId = undefined; } try { client.close(); } catch { /* already closed */ } }
}

function describeError(error: Error): string {
  const code = (error as NodeJS.ErrnoException).code;
  return error.message?.trim() || code || error.stack?.split('\n', 1)[0] || error.name || String(error);
}
