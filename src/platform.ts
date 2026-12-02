import type { API, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig, Service } from 'homebridge';
import { CastDevice } from './cast-device.js';
import { AirPlayTarget } from './airplay.js';
import { Bonjour } from 'bonjour-service';
import { selectIPv4, stableId } from './identity.js';
import type { CastStatus, PluginConfig, SpeakerConfig } from './types.js';

const PLUGIN = 'homebridge-google-cast-speaker';
const PLATFORM = 'GoogleCastSpeaker';
type Runtime = { accessory: PlatformAccessory; device: CastDevice; airplay: AirPlayTarget; service: Service; syncing: boolean; volume: number; muted: boolean; mediaState: number; targetState: number };

export class CastSpeakerPlatform implements DynamicPlatformPlugin {
  private readonly known = new Map<string, PlatformAccessory>();
  private readonly runtime = new Map<string, Runtime>();
  private readonly ip: string;
  private readonly log: Logger;
  private readonly Service;
  private readonly Characteristic;
  private browser?: Bonjour;

  constructor(log: Logger, config: PlatformConfig, private readonly api: API) {
    this.log = log; this.Service = api.hap.Service; this.Characteristic = api.hap.Characteristic;
    const cfg = config as PluginConfig;
    this.ip = selectIPv4(cfg.ipv4);
    this.log.info(`Google Cast speaker platform using IPv4 ${this.ip}`);
    api.on('didFinishLaunching', () => { void this.start(cfg); });
    api.on('shutdown', () => this.stop());
  }

  configureAccessory(accessory: PlatformAccessory): void { this.known.set(accessory.UUID, accessory); }

  private async start(config: PluginConfig): Promise<void> {
    const devices = config.speakers ?? [
      { name: 'Kitchen Speaker', ip: '192.168.1.223', port: 8009, id: 'kitchen-speaker' },
      { name: 'Exersise Speaker', ip: '192.168.1.222', port: 8009, id: 'exersise-speaker' },
    ];
    for (const speaker of devices) this.addSpeaker(speaker, config.syncVolume !== false);
    if (config.discover !== false) this.startDiscovery(config.syncVolume !== false);
  }

  private addSpeaker(config: SpeakerConfig, syncVolume: boolean): void {
    if ([...this.runtime.values()].some((runtime) => runtime.device.config.ip === config.ip)) return;
    const id = config.id || `${config.ip}:${config.port ?? 8009}`;
    const uuid = this.api.hap.uuid.generate(stableId(id));
    if (this.runtime.has(uuid)) return;
    let accessory = this.known.get(uuid);
    if (!accessory) { accessory = new this.api.platformAccessory(config.name, uuid); this.api.registerPlatformAccessories(PLUGIN, PLATFORM, [accessory]); }
    const info = accessory.getService(this.Service.AccessoryInformation)!;
    info.setCharacteristic(this.Characteristic.Manufacturer, 'Google').setCharacteristic(this.Characteristic.Model, 'Cast speaker').setCharacteristic(this.Characteristic.SerialNumber, id);
    const service = accessory.getService(this.Service.SmartSpeaker) ?? accessory.addService(this.Service.SmartSpeaker, config.name);
    service.setCharacteristic(this.Characteristic.Name, config.name);
    const device = new CastDevice(config, (message) => this.log.warn(message));
    const airplay = new AirPlayTarget(config.name, id, device, this.ip, (message) => this.log.info(message));
    const runtime: Runtime = { accessory, device, airplay, service, syncing: false, volume: 50, muted: false, mediaState: this.Characteristic.CurrentMediaState.STOP, targetState: this.Characteristic.TargetMediaState.STOP };
    this.runtime.set(uuid, runtime);
    this.bindControls(runtime, syncVolume);
    void airplay.start().catch((err: Error) => this.log.error(`${config.name}: AirPlay receiver failed: ${err.message}`));
    void device.connect().catch((err: Error) => this.log.warn(`${config.name}: Cast connection failed: ${err.message}`));
  }

  private bindControls(r: Runtime, syncVolume: boolean): void {
    const C = this.Characteristic;
    r.service.getCharacteristic(C.Mute).onGet(() => r.muted).onSet(async (input) => { const muted = Boolean(input); r.syncing = true; try { await r.device.setMuted(muted); r.muted = muted; } finally { r.syncing = false; } });
    r.service.getCharacteristic(C.Volume).onGet(() => r.volume).onSet(async (input) => { const value = Number(input); if (r.syncing) return; r.syncing = true; try { await r.device.setVolume(value / 100); r.volume = value; } finally { r.syncing = false; } });
    r.service.getCharacteristic(C.CurrentMediaState).updateValue(r.mediaState).onGet(() => r.mediaState);
    r.service.getCharacteristic(C.TargetMediaState).onGet(() => r.targetState).onSet(async (input) => {
      const target = Number(input);
      r.targetState = target;
      if (target === C.TargetMediaState.PLAY) await r.device.play();
      else if (target === C.TargetMediaState.PAUSE) await r.device.pause();
      else if (target === C.TargetMediaState.STOP) await r.device.stopPlayback();
    });
    const update = (status: CastStatus): void => {
      if (!syncVolume || r.syncing || !status.volume) return;
      r.syncing = true;
      if (typeof status.volume.level === 'number') { r.volume = Math.round(status.volume.level * 100); r.service.updateCharacteristic(C.Volume, r.volume); }
      if (typeof status.volume.muted === 'boolean') { r.muted = status.volume.muted; r.service.updateCharacteristic(C.Mute, r.muted); }
      r.syncing = false;
    };
    r.device.onStatus((status) => {
      update(status);
      if (!status.playerState) return;
      const mediaState = status.playerState === 'PLAYING' ? C.CurrentMediaState.PLAY : status.playerState === 'PAUSED' ? C.CurrentMediaState.PAUSE : C.CurrentMediaState.STOP;
      r.mediaState = mediaState;
      if (mediaState === C.CurrentMediaState.STOP) r.targetState = C.TargetMediaState.STOP;
      r.service.updateCharacteristic(C.CurrentMediaState, mediaState);
      r.service.updateCharacteristic(C.TargetMediaState, mediaState === C.CurrentMediaState.PLAY ? C.TargetMediaState.PLAY : mediaState === C.CurrentMediaState.PAUSE ? C.TargetMediaState.PAUSE : C.TargetMediaState.STOP);
    });
  }

  private startDiscovery(syncVolume: boolean): void {
    try {
      this.browser = new Bonjour();
      this.browser.find({ type: 'googlecast' }, (service) => {
        const address = service.addresses?.find((candidate) => /^\d+\.\d+\.\d+\.\d+$/.test(candidate));
        if (address) this.addSpeaker({ name: service.name, ip: address, port: service.port, id: service.txt?.id || service.name }, syncVolume);
      });
    } catch (err) { this.log.warn(`Cast discovery unavailable: ${String(err)}`); }
  }

  private stop(): void {
    this.browser?.destroy(); this.browser = undefined;
    for (const runtime of this.runtime.values()) { runtime.device.close(); runtime.airplay.stop(); }
    this.runtime.clear();
  }
}
