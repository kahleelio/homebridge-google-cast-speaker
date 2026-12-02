import { Client, DefaultMediaReceiver } from 'castv2-client';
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

  constructor(readonly config: SpeakerConfig, private readonly log: (message: string) => void) {}

  async connect(): Promise<void> {
    if (this.stopped || this.receiver) return;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<void>((resolve) => {
      const client = new Client();
      this.client = client;
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        this.log(`${this.config.name}: Cast connection timed out`);
        this.cleanupClient(client); this.scheduleRetry(); resolve();
      }, 10000);
      client.on('error', (err: Error) => {
        clearTimeout(timeout); this.log(`${this.config.name}: Cast connection error: ${err.message}`);
        this.cleanupClient(client); this.scheduleRetry(); resolve();
      });
      client.connect({ host: this.config.ip, port: this.config.port ?? 8009 }, () => {
        if (timedOut || this.stopped) { this.cleanupClient(client); resolve(); return; }
        clearTimeout(timeout); this.delay = 1000;
        client.launch(DefaultMediaReceiver, (err: Error | null, receiver: InstanceType<typeof DefaultMediaReceiver>) => {
          if (err) { this.log(`${this.config.name}: receiver launch failed: ${err.message}`); this.cleanupClient(client); this.scheduleRetry(); resolve(); return; }
          this.receiver = receiver;
          receiver.on('status', (status: CastStatus) => this.statusListeners.forEach((listener) => listener(status)));
          this.pollVolume(client);
          receiver.on('close', () => { this.receiver = undefined; this.cleanupClient(client); this.scheduleRetry(); });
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

  async load(url: string, contentType = 'audio/wav'): Promise<void> {
    await this.withReceiver((r, done) => r.load({ contentId: url, contentType, streamType: 'LIVE' }, { autoplay: true }, done));
  }

  close(): void { this.stopped = true; if (this.retry) clearTimeout(this.retry); if (this.volumePoll) clearInterval(this.volumePoll); this.statusListeners.clear(); if (this.client) this.cleanupClient(this.client); this.receiver = undefined; }
  private async withReceiver(action: (receiver: InstanceType<typeof DefaultMediaReceiver>, callback: (error?: Error) => void) => void): Promise<void> {
    await this.connect();
    if (!this.receiver) throw new Error(`${this.config.name} is not connected`);
    await new Promise<void>((resolve, reject) => {
      try { action(this.receiver!, (err) => err ? reject(err) : resolve()); } catch (err) { reject(err); }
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
    const read = (): void => client.getVolume((err, volume) => {
      if (!err && volume && this.client === client) this.statusListeners.forEach((listener) => listener({ volume }));
    });
    read();
    this.volumePoll = setInterval(read, 3000);
  }
  private cleanupClient(client: InstanceType<typeof Client>): void { if (this.client === client) this.client = undefined; try { client.close(); } catch { /* already closed */ } }
}
