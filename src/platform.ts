import type { API, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig, Service } from 'homebridge';
import { CastDevice } from './cast-device.js';
import { ShairportTarget } from './shairport-target.js';
import { Bonjour } from 'bonjour-service';
import { speakerConfigFromCastRecord } from './cast-discovery.js';
import { selectIPv4Interface, stableId } from './identity.js';
import type { CastStatus, PluginConfig, PluginLogLevel, SpeakerConfig } from './types.js';

const PLUGIN = 'homebridge-google-cast-speaker';
const PLATFORM = 'GoogleCastSpeaker';
interface AirPlayService { start(): Promise<void>; stop(): void | Promise<void> }
type Runtime = { accessory: PlatformAccessory; device: CastDevice; airplay: AirPlayService; service: Service; syncing: boolean; volumeCommand?: Promise<void>; volume: number; muted: boolean; mediaState: number; targetState: number };

export class CastSpeakerPlatform implements DynamicPlatformPlugin {
  private readonly known = new Map<string, PlatformAccessory>();
  private readonly runtime = new Map<string, Runtime>();
  private readonly ip: string;
  private readonly interfaceName: string;
  private readonly log: Logger;
  private readonly Service;
  private readonly Characteristic;
  private readonly configuredLogLevel: PluginLogLevel;
  private browser?: Bonjour;
  private stopping = false;

  constructor(log: Logger, config: PlatformConfig, private readonly api: API) {
    this.log = log; this.Service = api.hap.Service; this.Characteristic = api.hap.Characteristic;
    const cfg = config as PluginConfig;
    this.configuredLogLevel = cfg.logLevel ?? 'info';
    this.configShairportPath = cfg.shairportSyncPath || 'shairport-sync';
    const ipv4 = selectIPv4Interface(cfg.ipv4);
    this.ip = ipv4.address; this.interfaceName = ipv4.interfaceName;
    this.writeLog('info', `Google Cast speaker platform using IPv4 ${this.ip} on ${this.interfaceName}`);
    api.on('didFinishLaunching', () => { void this.start(cfg); });
    api.on('shutdown', () => { void this.stop(); });
  }

  configureAccessory(accessory: PlatformAccessory): void { this.known.set(accessory.UUID, accessory); }

  private async start(config: PluginConfig): Promise<void> {
    const devices = config.speakers ?? [];
    this.writeLog('info', `Starting with ${devices.length} manually configured Cast speaker(s); discovery ${config.discover === false ? 'disabled' : 'enabled'}`);
    if (devices.length === 0 && config.discover === false) this.writeLog('warn', 'No speakers are configured and automatic Cast discovery is disabled');
    this.writeLog('info', `Cast volume synchronization ${config.syncVolume === false ? 'disabled' : 'enabled'}; Homebridge log level ${this.configuredLogLevel}`);
    for (const speaker of devices) this.addSpeaker(speaker, config.syncVolume !== false);
    if (config.discover !== false) this.startDiscovery(config.syncVolume !== false);
  }

  private addSpeaker(config: SpeakerConfig, syncVolume: boolean): void {
    if ([...this.runtime.values()].some((runtime) => runtime.device.config.ip === config.ip)) {
      this.writeLog('debug', `Ignoring duplicate Cast device at ${config.ip}`);
      return;
    }
    const id = config.id?.trim() || `${config.ip}:${config.port ?? 8009}`;
    const name = config.name?.trim() || `Google Cast Speaker ${id.slice(-4)}`;
    const speaker = { ...config, id, name };
    try {
      const uuid = this.api.hap.uuid.generate(stableId(id));
      if (this.runtime.has(uuid)) { this.writeLog('debug', `${name}: ignoring duplicate stable device identifier ${id}`); return; }
      let accessory = this.known.get(uuid);
      if (!accessory) {
        accessory = new this.api.platformAccessory(name, uuid);
        this.api.registerPlatformAccessories(PLUGIN, PLATFORM, [accessory]);
        this.writeLog('info', `${name}: registered new HomeKit speaker accessory`);
      } else {
        this.writeLog('info', `${name}: restored cached HomeKit speaker accessory`);
      }
      accessory.displayName = name;
      accessory.category = this.api.hap.Categories.SPEAKER;
      const info = accessory.getService(this.Service.AccessoryInformation)!;
      info.setCharacteristic(this.Characteristic.Name, name).setCharacteristic(this.Characteristic.Manufacturer, 'Google').setCharacteristic(this.Characteristic.Model, 'Cast speaker').setCharacteristic(this.Characteristic.SerialNumber, id);
      const service = accessory.getService(this.Service.SmartSpeaker) ?? accessory.addService(this.Service.SmartSpeaker, name);
      service.setCharacteristic(this.Characteristic.Name, name).setCharacteristic(this.Characteristic.ConfiguredName, name);
      service.getCharacteristic(this.Characteristic.ConfiguredName).onSet(async () => undefined);
      const device = new CastDevice(speaker, (message, level = 'debug') => this.writeLog(level, message));
      const airplay: AirPlayService = new ShairportTarget(name, id, this.configShairportPath, device, this.ip, this.interfaceName, (message, level = 'debug') => this.writeLog(level, message));
      const runtime: Runtime = { accessory, device, airplay, service, syncing: false, volume: 50, muted: false, mediaState: this.Characteristic.CurrentMediaState.STOP, targetState: this.Characteristic.TargetMediaState.STOP };
      this.runtime.set(uuid, runtime);
      service.updateCharacteristic(this.Characteristic.Mute, runtime.muted);
      service.updateCharacteristic(this.Characteristic.Volume, runtime.volume);
      this.bindControls(runtime, syncVolume);
      this.writeLog('info', `${name}: HomeKit speaker and AirPlay receiver configured (Cast ${speaker.ip}:${speaker.port ?? 8009}, AirPlay advertised on ${this.ip})`);
      void airplay.start().catch((err: Error) => this.writeLog('error', `${name}: AirPlay 2 receiver failed: ${describeError(err)}`));
      void device.connect().catch((err: Error) => this.writeLog('warn', `${name}: Cast connection failed: ${describeError(err)}`));
    } catch (err) {
      this.writeLog('error', `${name}: failed to create Cast speaker accessory: ${describeError(err)}`);
    }
  }

  private bindControls(r: Runtime, syncVolume: boolean): void {
    const C = this.Characteristic;
    r.service.getCharacteristic(C.Mute).onGet(() => r.muted).onSet(async (input) => {
      const muted = Boolean(input);
      this.writeLog('debug', `${r.accessory.displayName}: HomeKit requested mute=${muted}`);
      try {
        await this.enqueueVolumeCommand(r, async () => {
          await r.device.setMuted(muted);
          r.muted = muted;
          r.service.updateCharacteristic(C.Mute, muted);
        });
        this.writeLog('info', `${r.accessory.displayName}: mute set to ${muted ? 'on' : 'off'} from HomeKit`);
      } catch (error) {
        this.writeLog('warn', `${r.accessory.displayName}: HomeKit mute command failed: ${describeError(error)}`);
        throw error;
      }
    });
    r.service.getCharacteristic(C.Volume).onGet(() => r.volume).onSet(async (input) => {
      const requested = Number(input);
      if (!Number.isFinite(requested)) throw new Error('HomeKit supplied an invalid volume value');
      const value = Math.max(0, Math.min(100, Math.round(requested)));
      this.writeLog('debug', `${r.accessory.displayName}: HomeKit requested volume ${value}%`);
      try {
        await this.enqueueVolumeCommand(r, async () => {
          await r.device.setVolume(value / 100);
          r.volume = value;
          r.service.updateCharacteristic(C.Volume, value);
        });
        this.writeLog('info', `${r.accessory.displayName}: volume set to ${value}% from HomeKit`);
      } catch (error) {
        this.writeLog('warn', `${r.accessory.displayName}: HomeKit volume command failed: ${describeError(error)}`);
        throw error;
      }
    });
    r.service.getCharacteristic(C.CurrentMediaState).updateValue(r.mediaState).onGet(() => r.mediaState);
    r.service.getCharacteristic(C.TargetMediaState).updateValue(r.targetState).onGet(() => r.targetState).onSet(async (input) => {
      const target = Number(input);
      const command = target === C.TargetMediaState.PLAY ? 'play' : target === C.TargetMediaState.PAUSE ? 'pause' : target === C.TargetMediaState.STOP ? 'stop' : `unsupported state ${target}`;
      this.writeLog('debug', `${r.accessory.displayName}: HomeKit requested media command ${command}`);
      try {
        if (target === C.TargetMediaState.PLAY) await r.device.play();
        else if (target === C.TargetMediaState.PAUSE) await r.device.pause();
        else if (target === C.TargetMediaState.STOP) await r.device.stopPlayback();
        else throw new Error(`Unsupported HomeKit media state: ${target}`);
        r.targetState = target;
        r.service.updateCharacteristic(C.TargetMediaState, target);
        this.writeLog('info', `${r.accessory.displayName}: HomeKit media command succeeded (${command})`);
      } catch (error) {
        this.writeLog('warn', `${r.accessory.displayName}: HomeKit playback command failed (${command}): ${describeError(error)}`);
        throw error;
      }
    });
    const update = (status: CastStatus): void => {
      if (syncVolume && !r.syncing && status.volume) {
        const oldVolume = r.volume;
        const oldMuted = r.muted;
        r.syncing = true;
        try {
          if (typeof status.volume.level === 'number') { r.volume = Math.round(status.volume.level * 100); r.service.updateCharacteristic(C.Volume, r.volume); }
          if (typeof status.volume.muted === 'boolean') { r.muted = status.volume.muted; r.service.updateCharacteristic(C.Mute, r.muted); }
        } finally { r.syncing = false; }
        if (oldVolume !== r.volume || oldMuted !== r.muted) {
          this.writeLog('info', `${r.accessory.displayName}: HomeKit volume synchronized from Google Cast${oldVolume !== r.volume ? ` (${r.volume}%)` : ''}${oldMuted !== r.muted ? `; mute ${r.muted ? 'on' : 'off'}` : ''}`);
        }
      }
    };
    r.device.onStatus((status) => {
      update(status);
      if (!status.playerState) return;
      const mediaState = status.playerState === 'PLAYING' ? C.CurrentMediaState.PLAY
        : status.playerState === 'PAUSED' ? C.CurrentMediaState.PAUSE
          : status.playerState === 'BUFFERING' ? C.CurrentMediaState.LOADING
            : status.playerState === 'IDLE' ? C.CurrentMediaState.STOP
              : undefined;
      if (mediaState === undefined) return;
      r.mediaState = mediaState;
      if (mediaState === C.CurrentMediaState.STOP) r.targetState = C.TargetMediaState.STOP;
      else if (mediaState === C.CurrentMediaState.PLAY || mediaState === C.CurrentMediaState.LOADING) r.targetState = C.TargetMediaState.PLAY;
      else if (mediaState === C.CurrentMediaState.PAUSE) r.targetState = C.TargetMediaState.PAUSE;
      r.service.updateCharacteristic(C.CurrentMediaState, mediaState);
      r.service.updateCharacteristic(C.TargetMediaState, r.targetState);
    });
  }

  private enqueueVolumeCommand(runtime: Runtime, command: () => Promise<void>): Promise<void> {
    const previous = runtime.volumeCommand ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(async () => {
      runtime.syncing = true;
      try { await command(); }
      finally { runtime.syncing = false; }
    });
    runtime.volumeCommand = current;
    return current.finally(() => {
      if (runtime.volumeCommand === current) runtime.volumeCommand = undefined;
    });
  }

  private startDiscovery(syncVolume: boolean): void {
    try {
      this.browser = new Bonjour({}, (error: Error) => this.writeLog('warn', `Cast mDNS discovery error: ${describeError(error)}`));
      this.writeLog('info', 'Listening for Google Cast devices on _googlecast._tcp');
      const browser = this.browser.find({ type: 'googlecast' }, (service) => {
        const speaker = speakerConfigFromCastRecord(service);
        if (speaker) {
          this.writeLog('debug', `Discovered Cast device ${speaker.name} (${speaker.ip}:${speaker.port ?? 8009})`);
          this.addSpeaker(speaker, syncVolume);
        } else {
          this.writeLog('debug', `Ignoring Cast service record without a usable IPv4 address (${service.name || 'unnamed'})`);
        }
      });
      browser.on('down', (service) => {
        const speaker = speakerConfigFromCastRecord(service);
        this.writeLog('warn', `Cast device disappeared from mDNS discovery: ${speaker?.name ?? service.name}${speaker ? ` (${speaker.ip}:${speaker.port ?? 8009})` : ''}; Cast connection recovery will continue`);
      });
    } catch (err) { this.writeLog('warn', `Cast discovery unavailable: ${describeError(err)}`); }
  }

  private readonly configShairportPath: string;

  private async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.writeLog('info', 'Stopping Cast speaker platform and AirPlay receivers');
    this.browser?.destroy(); this.browser = undefined;
    await Promise.all([...this.runtime.values()].map(async (runtime) => {
      try { await runtime.airplay.stop(); }
      catch (error) { this.writeLog('warn', `${runtime.accessory.displayName}: AirPlay shutdown failed: ${describeError(error)}`); }
      finally { runtime.device.close(); }
    }));
    this.runtime.clear();
  }

  private writeLog(level: PluginLogLevel, message: string): void {
    const order: Record<PluginLogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };
    if (order[level] <= order[this.configuredLogLevel]) this.log[level](message);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message?.trim() || error.name;
  return String(error);
}
