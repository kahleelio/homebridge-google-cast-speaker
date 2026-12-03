import type { API, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig } from 'homebridge';
export declare class CastSpeakerPlatform implements DynamicPlatformPlugin {
    private readonly api;
    private readonly known;
    private readonly runtime;
    private readonly ip;
    private readonly interfaceName;
    private readonly log;
    private readonly Service;
    private readonly Characteristic;
    private readonly configuredLogLevel;
    private browser?;
    private stopping;
    constructor(log: Logger, config: PlatformConfig, api: API);
    configureAccessory(accessory: PlatformAccessory): void;
    private start;
    private addSpeaker;
    private bindControls;
    private enqueueVolumeCommand;
    private startDiscovery;
    private readonly configShairportPath;
    private stop;
    private writeLog;
}
