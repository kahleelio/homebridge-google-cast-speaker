import type { CastDevice } from './cast-device.js';
/** Runs a separately installed Shairport Sync AirPlay 2 receiver and forwards its PCM stdout to Cast. */
export declare class ShairportTarget {
    private readonly name;
    private readonly id;
    private readonly binary;
    private readonly cast;
    private readonly address;
    private readonly interfaceName;
    private readonly log;
    private child?;
    private workDir?;
    private readonly audio;
    private loaded;
    private stopping;
    private restartTimer?;
    private restartDelay;
    private configPath?;
    private readonly port;
    private readonly serviceName;
    private readonly clockName;
    constructor(name: string, id: string, binary: string, cast: CastDevice, address: string, interfaceName: string, log: (message: string) => void);
    start(): Promise<void>;
    private launch;
    stop(): Promise<void>;
    private cleanup;
}
export declare function shairportConfig(name: string, port: number, clockName: string, deviceIdMac: string, address: string, interfaceName: string): string;
