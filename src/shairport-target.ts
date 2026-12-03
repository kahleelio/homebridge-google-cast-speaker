import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createSocket, type Socket } from 'node:dgram';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { PcmHttpStream } from './audio-stream.js';
import type { CastDevice } from './cast-device.js';
import type { PluginLogger } from './types.js';
import { stableMac } from './identity.js';
import { AirPlaySessionGate, parseShairportMetadata, playbackEventForMetadata, textFieldForMetadata } from './shairport-metadata.js';

const allocatedPorts = new Map<number, string>();

/** Runs a separately installed Shairport Sync AirPlay 2 receiver and forwards its PCM stdout to Cast. */
export class ShairportTarget {
  private child?: ChildProcessByStdio<null, Readable, Readable>;
  private workDir?: string;
  private readonly audio: PcmHttpStream;
  private loaded = false;
  private stopping = false;
  private restartTimer?: NodeJS.Timeout;
  private restartDelay = 1000;
  private configPath?: string;
  private metadataSocket?: Socket;
  private metadataPort?: number;
  private readonly session = new AirPlaySessionGate();
  private loading = false;
  private hasSessionAudio = false;
  private sessionGeneration = 0;
  private loadTimer?: NodeJS.Timeout;
  private readonly trackMetadata: { title?: string; artist?: string; album?: string } = {};
  private sourceName?: string;
  private readonly port: number;
  private readonly serviceName: string;
  private readonly clockName: string;
  private pcmReceivedThisSession = false;

  constructor(private readonly name: string, private readonly id: string, private readonly binary: string, private readonly cast: CastDevice, private readonly address: string, private readonly interfaceName: string, private readonly log: PluginLogger) {
    const hash = createHash('sha256').update(id).digest('hex');
    this.port = reservePort(id, hash);
    this.serviceName = `${name.slice(0, 42)} ${hash.slice(0, 6)}`;
    this.clockName = `/nqptp-${hash.slice(0, 24)}`;
    this.audio = new PcmHttpStream(this.address, (error) => {
      this.log(`${this.name}: HTTP audio stream failed: ${error.message}`, 'error');
      this.endAirPlaySession();
    }, (message, level) => this.log(`${this.name}: ${message}`, level));
  }

  async start(): Promise<void> {
    this.log(`${this.name}: starting AirPlay 2 receiver with ${this.binary} on ${this.interfaceName} (${this.address})`, 'info');
    await this.audio.listen();
    try {
      this.metadataPort = await this.listenForMetadata();
      this.workDir = await mkdtemp(join(tmpdir(), 'homebridge-cast-airplay2-'));
      this.configPath = join(this.workDir, 'shairport-sync.conf');
      await writeFile(this.configPath, shairportConfig(this.serviceName, this.port, this.clockName, stableMac(this.id), this.address, this.interfaceName, this.metadataPort), { mode: 0o600 });
      this.log(`${this.name}: Shairport Sync configuration prepared; deterministic AirPlay ID ${stableMac(this.id)}`, 'debug');
      this.launch();
    } catch (error) {
      this.log(`${this.name}: AirPlay receiver startup failed: ${describeError(error)}`, 'error');
      this.metadataSocket?.close(); this.metadataSocket = undefined;
      this.audio.close();
      throw error;
    }
  }

  private async listenForMetadata(): Promise<number> {
    const socket = createSocket('udp4');
    this.metadataSocket = socket;
    socket.on('message', (packet) => this.handleMetadata(packet));
    socket.on('error', (error) => this.log(`${this.name}: Shairport metadata socket error: ${error.message}`, 'error'));
    return await new Promise<number>((resolve, reject) => {
      const onError = (error: Error): void => { socket.removeListener('listening', onListening); reject(error); };
      const onListening = (): void => {
        socket.removeListener('error', onError);
        const address = socket.address() as AddressInfo;
        resolve(address.port);
      };
      socket.once('error', onError);
      socket.once('listening', onListening);
      socket.bind(0, '127.0.0.1');
    });
  }

  private handleMetadata(packet: Buffer): void {
    const message = parseShairportMetadata(packet);
    if (!message) return;
    const field = textFieldForMetadata(message);
    if (field && this.trackMetadata[field] !== message.value) {
      this.trackMetadata[field] = message.value;
      this.log(`${this.name}: AirPlay metadata ${field} updated: ${message.value}`, 'debug');
    }
    if (message.type === 'ssnc' && message.code === 'snam' && this.sourceName !== message.value) {
      this.sourceName = message.value;
      this.log(`${this.name}: AirPlay sender connected${message.value ? ` (${message.value})` : ''}`, 'info');
    }
    const event = playbackEventForMetadata(message);
    if (!event) return;
    const wasActive = this.session.isActive;
    const wasPaused = this.session.isPaused;
    this.session.apply(event);
    if (event === 'start') this.beginAirPlaySession(false, wasActive, wasPaused);
    else if (event === 'resume') this.beginAirPlaySession(true, wasActive, wasPaused);
    else if (event === 'pause') this.pauseAirPlaySession(wasActive);
    else if (event === 'stop') this.endAirPlaySession();
  }

  private beginAirPlaySession(resume: boolean, wasActive: boolean, wasPaused: boolean): void {
    if (this.stopping) return;
    if (wasActive) return;
    if (!resume && !wasPaused) {
      delete this.trackMetadata.title; delete this.trackMetadata.artist; delete this.trackMetadata.album;
      this.sourceName = undefined;
    }
    this.audio.reset();
    this.sessionGeneration++;
    this.hasSessionAudio = false;
    this.pcmReceivedThisSession = false;
    this.log(`${this.name}: AirPlay audio ${resume ? 'resumed' : 'session started'}${this.sourceName ? ` from ${this.sourceName}` : ''}`, 'info');
  }

  private pauseAirPlaySession(wasActive: boolean): void {
    if (!wasActive) return;
    this.log(`${this.name}: AirPlay session paused`, 'info');
    this.hasSessionAudio = false;
    this.sessionGeneration++;
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = undefined;
    this.audio.reset();
    const shouldPause = this.loaded;
    this.loaded = false;
    if (shouldPause) void this.cast.pause().catch((error: Error) => this.log(`${this.name}: Cast pause failed: ${describeError(error)}`, 'warn'));
  }

  private endAirPlaySession(): void {
    const shouldStop = this.loaded || this.loading;
    const wasActive = this.session.isActive || this.session.isPaused || this.hasSessionAudio || shouldStop;
    if (wasActive) this.log(`${this.name}: AirPlay session ended`, 'info');
    this.session.reset();
    this.hasSessionAudio = false;
    this.sessionGeneration++;
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = undefined;
    this.audio.reset();
    this.loaded = false;
    delete this.trackMetadata.title; delete this.trackMetadata.artist; delete this.trackMetadata.album;
    this.sourceName = undefined;
    if (shouldStop) void this.cast.stopPlayback().catch((error: Error) => this.log(`${this.name}: Cast stop failed: ${describeError(error)}`, 'warn'));
  }

  private scheduleCastLoad(): void {
    if (!this.session.isActive || !this.hasSessionAudio || this.stopping || this.loaded || this.loading || this.loadTimer) return;
    // Give Shairport time to emit title/artist/album metadata before the Cast LOAD.
    this.loadTimer = setTimeout(() => {
      this.loadTimer = undefined;
      void this.loadActiveSession();
    }, 250);
  }

  private async loadActiveSession(): Promise<void> {
    if (!this.session.isActive || this.stopping || this.loaded || this.loading) return;
    const generation = this.sessionGeneration;
    this.loading = true;
    const metadata = {
      ...(this.trackMetadata.title ? { title: this.trackMetadata.title } : this.sourceName ? { title: `AirPlay from ${this.sourceName}` } : {}),
      ...(this.trackMetadata.artist ? { artist: this.trackMetadata.artist } : {}),
      ...(this.trackMetadata.album ? { albumName: this.trackMetadata.album } : {}),
    };
    this.log(`${this.name}: forwarding live AirPlay audio to Google Cast${metadata.title ? ` (${metadata.title})` : ''}`, 'info');
    try {
      await this.cast.load(this.audio.url, 'audio/wav', metadata);
      if (generation !== this.sessionGeneration || !this.session.isActive) {
        if (!this.session.isActive) await this.cast.stopPlayback().catch(() => undefined);
        return;
      }
      this.loaded = true;
      this.restartDelay = 1000;
      this.log(`${this.name}: Google Cast accepted the AirPlay audio stream`, 'info');
    } catch (error) {
      this.log(`${this.name}: Cast rejected the active AirPlay stream: ${describeError(error)}`, 'error');
      this.audio.reset();
      this.hasSessionAudio = false;
    } finally {
      this.loading = false;
      if (this.session.isActive && !this.loaded) this.scheduleCastLoad();
    }
  }

  private launch(): void {
    if (this.stopping || !this.configPath) return;
    this.audio.reset();
    this.loaded = false;
    this.pcmReceivedThisSession = false;
    this.log(`${this.name}: launching Shairport Sync AirPlay receiver`, 'info');
    const child = spawn(this.binary, ['-c', this.configPath], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    child.stdout.on('data', (chunk: Buffer) => {
      if (!this.session.isActive) return;
      this.hasSessionAudio = true;
      if (!this.pcmReceivedThisSession) {
        this.pcmReceivedThisSession = true;
        this.log(`${this.name}: received AirPlay PCM audio (48 kHz, stereo, 16-bit)`, 'info');
      }
      // Config fixes the native receiver output at signed 16-bit stereo PCM, 48 kHz.
      this.audio.write(chunk, 48000, 2);
      this.scheduleCastLoad();
    });
    child.stderr.on('data', (data: Buffer) => {
      const lines = data.toString('utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      for (const line of lines) this.log(`${this.name}: Shairport Sync: ${line}`, 'debug');
    });
    child.once('error', (error) => this.log(`${this.name}: cannot start Shairport Sync (${this.binary}): ${describeError(error)}`, 'error'));
    child.once('exit', (code, signal) => {
      this.child = undefined;
      if (!this.stopping) this.log(`${this.name}: Shairport Sync exited (code=${String(code)}, signal=${String(signal)}). Check AirPlay 2 build and NQPTP.`, 'warn');
      this.endAirPlaySession();
      if (!this.stopping) {
        this.restartTimer = setTimeout(() => { this.restartTimer = undefined; this.launch(); }, this.restartDelay);
        this.log(`${this.name}: scheduling AirPlay receiver restart in ${Math.round(this.restartDelay / 1000)}s`, 'warn');
        this.restartDelay = Math.min(this.restartDelay * 2, 30000);
      }
    });
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.log(`${this.name}: stopping AirPlay receiver and audio stream`, 'info');
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = undefined;
    const shouldStop = this.loaded || this.loading;
    this.session.reset();
    this.hasSessionAudio = false;
    this.sessionGeneration++;
    const child = this.child;
    this.child = undefined;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        child.kill('SIGTERM');
      });
    }
    this.audio.close();
    this.metadataSocket?.close(); this.metadataSocket = undefined;
    await this.cleanup();
    this.configPath = undefined;
    this.restartDelay = 1000;
    if (allocatedPorts.get(this.port) === this.id) allocatedPorts.delete(this.port);
    if (shouldStop) await this.cast.stopPlayback().catch(() => undefined);
    this.loaded = false;
    this.log(`${this.name}: AirPlay receiver stopped`, 'info');
  }

  private async cleanup(): Promise<void> {
    if (!this.workDir) return;
    const dir = this.workDir;
    this.workDir = undefined;
    await rm(dir, { recursive: true, force: true }).catch((error: Error) => this.log(`${this.name}: unable to remove temporary Shairport config: ${describeError(error)}`, 'warn'));
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message?.trim() || error.name;
  return String(error);
}

export function shairportConfig(name: string, port: number, clockName: string, deviceIdMac: string, address: string, interfaceName: string, metadataPort?: number): string {
  const safeName = name.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replace(/[\r\n\0]/g, ' ');
  const safeInterface = interfaceName.replace(/["\\\r\n\0]/g, '');
  if (!/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(deviceIdMac)) throw new Error('Invalid locally administered AirPlay device ID');
  const deviceId = deviceIdMac.replaceAll(':', '');
  const metadata = metadataPort ? `metadata = {\n  enabled = "yes";\n  socket_address = "127.0.0.1";\n  socket_port = ${metadataPort};\n};\n` : '';
  return `general = {\n  name = "${safeName}";\n  address = "${address}";\n  interface = "${safeInterface}";\n  port = ${port};\n  airplay_device_id = 0x${deviceId}L;\n  output_backend = "stdout";\n  mdns_backend = "avahi";\n  service_type = "airplay2";\n  nqptp_shared_memory_interface_name = "${clockName}";\n};\nstdout = {\n  output_rate = 48000;\n  output_format = "S16_LE";\n  output_channels = 2;\n};\n${metadata}`;
}

function reservePort(id: string, hash: string): number {
  let port = 10000 + (Number.parseInt(hash.slice(0, 8), 16) % 40000);
  while (allocatedPorts.has(port) && allocatedPorts.get(port) !== id) port = port >= 49999 ? 10000 : port + 1;
  allocatedPorts.set(port, id);
  return port;
}
