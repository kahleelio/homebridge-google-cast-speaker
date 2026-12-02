import { AirPlayReceiver } from '@sonn-audio/node-airplay';
import { Bonjour } from 'bonjour-service';
import type { CastDevice } from './cast-device.js';
import { PcmHttpStream } from './audio-stream.js';
import { stableMac } from './identity.js';

export class AirPlayTarget {
  private receiver?: AirPlayReceiver;
  private bonjour?: Bonjour;
  private service?: ReturnType<Bonjour['publish']>;
  private active = false;
  private readonly audio: PcmHttpStream;
  private loading?: Promise<void>;

  constructor(private readonly name: string, private readonly id: string, private readonly cast: CastDevice, private readonly address: string, private readonly log: (message: string) => void) {
    this.audio = new PcmHttpStream(address, (error) => {
      this.log(`${this.name}: PCM stream error: ${error.message}`);
      this.receiver?.stop(); this.receiver = undefined; this.active = false;
      void this.cast.stopPlayback().catch(() => undefined);
    });
  }

  async start(): Promise<void> {
    if (this.receiver) return;
    await this.audio.listen();
    const mac = Buffer.from(stableMac(this.id).split(':').map((part) => Number.parseInt(part, 16)));
    this.receiver = new AirPlayReceiver({ name: this.name, model: 'Google Cast Speaker', mac }, (event) => {
      if (event.type === 'pcm') {
        this.audio.write(event.data, event.sampleRate, event.channels);
        if (!this.active) {
          this.active = true;
          this.loading = this.cast.load(this.audio.url, 'audio/wav').then(() => this.log(`${this.name}: forwarding AirPlay PCM to Cast over HTTP`))
            .catch((error: Error) => { this.active = false; this.log(`${this.name}: Cast could not load the AirPlay stream: ${error.message}`); });
        }
      } else if (event.type === 'stop' || event.type === 'flush') {
        this.active = false;
        void this.cast.stopPlayback().catch((error: Error) => this.log(`${this.name}: Cast stop failed: ${error.message}`));
      }
    });
    const ad = await this.receiver.start();
    this.bonjour = new Bonjour();
    this.service = this.bonjour.publish({ name: ad.instanceName, type: 'airplay', port: ad.port, txt: ad.txt, disableIPv6: true });
    this.bonjour.publish({ name: ad.instanceName, type: 'raop', port: ad.port, txt: { ...ad.txt, deviceid: stableMac(this.id).replaceAll(':', '') }, disableIPv6: true });
  }

  stop(): void {
    try { this.service?.stop(); } catch { /* service may already have stopped */ }
    this.bonjour?.destroy(); this.bonjour = undefined; this.service = undefined;
    this.receiver?.stop(); this.receiver = undefined; this.active = false;
    this.audio.close();
  }
}
