import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { PcmHttpStream } from './audio-stream.js';
import type { CastDevice } from './cast-device.js';
import { stableMac } from './identity.js';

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
  private readonly port: number;
  private readonly serviceName: string;
  private readonly clockName: string;

  constructor(private readonly name: string, private readonly id: string, private readonly binary: string, private readonly cast: CastDevice, private readonly address: string, private readonly interfaceName: string, private readonly log: (message: string) => void) {
    const hash = createHash('sha256').update(id).digest('hex');
    this.port = reservePort(id, hash);
    this.serviceName = `${name.slice(0, 42)} ${hash.slice(0, 6)}`;
    this.clockName = `/nqptp-${hash.slice(0, 24)}`;
    this.audio = new PcmHttpStream(this.address, (error) => {
      this.log(`${this.name}: HTTP audio stream failed: ${error.message}`);
      this.child?.kill('SIGTERM'); this.loaded = false;
      void this.cast.stopPlayback().catch(() => undefined);
    });
  }

  async start(): Promise<void> {
    await this.audio.listen();
    this.workDir = await mkdtemp(join(tmpdir(), 'homebridge-cast-airplay2-'));
    this.configPath = join(this.workDir, 'shairport-sync.conf');
    await writeFile(this.configPath, shairportConfig(this.serviceName, this.port, this.clockName, stableMac(this.id), this.address, this.interfaceName), { mode: 0o600 });
    this.launch();
  }

  private launch(): void {
    if (this.stopping || !this.configPath) return;
    this.audio.reset();
    this.loaded = false;
    const child = spawn(this.binary, ['-c', this.configPath], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    child.stdout.on('data', (chunk: Buffer) => {
      // Config fixes the native receiver output at signed 16-bit stereo PCM, 48 kHz.
      this.audio.write(chunk, 48000, 2);
      if (!this.loaded) {
        this.loaded = true;
        void this.cast.load(this.audio.url, 'audio/wav').then(() => this.log(`${this.name}: AirPlay 2 PCM is playing through Google Cast`))
          .catch((error: Error) => { this.loaded = false; this.log(`${this.name}: Cast rejected the live AirPlay stream: ${error.message}`); });
      }
    });
    child.stderr.on('data', (data: Buffer) => this.log(`${this.name}: Shairport Sync: ${data.toString('utf8').trim()}`));
    child.once('error', (error) => this.log(`${this.name}: cannot start Shairport Sync (${this.binary}): ${error.message}`));
    child.once('exit', (code, signal) => {
      this.child = undefined;
      if (!this.stopping) this.log(`${this.name}: Shairport Sync exited (code=${String(code)}, signal=${String(signal)}). Check AirPlay 2 build and NQPTP.`);
      if (this.loaded) void this.cast.stopPlayback().catch(() => undefined);
      this.loaded = false;
      if (!this.stopping) {
        this.restartTimer = setTimeout(() => { this.restartTimer = undefined; this.launch(); }, this.restartDelay);
        this.restartDelay = Math.min(this.restartDelay * 2, 30000);
      }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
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
    await this.cleanup();
    this.configPath = undefined;
    this.restartDelay = 1000;
    if (allocatedPorts.get(this.port) === this.id) allocatedPorts.delete(this.port);
    if (this.loaded) await this.cast.stopPlayback().catch(() => undefined);
    this.loaded = false;
  }

  private async cleanup(): Promise<void> {
    if (!this.workDir) return;
    const dir = this.workDir;
    this.workDir = undefined;
    await rm(dir, { recursive: true, force: true }).catch((error: Error) => this.log(`${this.name}: unable to remove temporary Shairport config: ${error.message}`));
  }
}

export function shairportConfig(name: string, port: number, clockName: string, deviceIdMac: string, address: string, interfaceName: string): string {
  const safeName = name.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replace(/[\r\n\0]/g, ' ');
  const safeInterface = interfaceName.replace(/["\\\r\n\0]/g, '');
  if (!/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(deviceIdMac)) throw new Error('Invalid locally administered AirPlay device ID');
  const deviceId = deviceIdMac.replaceAll(':', '');
  return `general = {\n  name = "${safeName}";\n  address = "${address}";\n  interface = "${safeInterface}";\n  port = ${port};\n  airplay_device_id = 0x${deviceId}L;\n  output_backend = "stdout";\n  mdns_backend = "avahi";\n  service_type = "airplay2";\n  nqptp_shared_memory_interface_name = "${clockName}";\n};\nstdout = {\n  output_rate = 48000;\n  output_format = "S16_LE";\n  output_channels = 2;\n};\ndiagnostics = {\n  log_output_to = "stderr";\n};\n`;
}

function reservePort(id: string, hash: string): number {
  let port = 10000 + (Number.parseInt(hash.slice(0, 8), 16) % 40000);
  while (allocatedPorts.has(port) && allocatedPorts.get(port) !== id) port = port >= 49999 ? 10000 : port + 1;
  allocatedPorts.set(port, id);
  return port;
}
