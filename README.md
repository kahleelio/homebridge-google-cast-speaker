# homebridge-google-cast-speaker

Homebridge platform plugin that exposes Google Cast speakers as individual HomeKit Smart Speaker accessories and runs a separate AirPlay 2 receiver for each configured speaker.

## Current status

This is an early implementation. Cast connection, media receiver launch, HomeKit media state, play/pause, mute, and volume controls are implemented. Automatic discovery uses `_googlecast._tcp`; static IP entries are also supported. For each speaker, the plugin starts Shairport Sync in AirPlay 2 mode, captures 48 kHz signed 16-bit stereo PCM, serves it as a bounded HTTP WAV live stream, and issues Cast LOAD to that speaker. Hardware control and AirPlay 2 playback have **not** been validated on physical Google Home Minis.

AirPlay receiving uses the external Shairport Sync project rather than a partial Node protocol implementation. It handles AirPlay 2 pairing, realtime and buffered audio decoding, and multichannel downmix before emitting PCM. Each configured Cast speaker gets its own Shairport Sync process, explicit stable AirPlay device ID derived from the configured stable speaker ID, network port and NQPTP clock name. The receiver binds to the selected IPv4 interface. Shairport Sync advertises each receiver through Avahi; the plugin does not duplicate those AirPlay advertisements.

### AirPlay 2 prerequisite

The Homebridge host must run Linux with Shairport Sync built for AirPlay 2 and its `stdout` PCM backend, plus one system NQPTP daemon and Avahi. Shairport Sync must be built with AirPlay 2, FFmpeg, OpenSSL and stdout support; NQPTP must support multiple clients and have exclusive access to timing ports 319 and 320. The plugin starts one Shairport Sync process per speaker, each with its own listening port and NQPTP clock. See the upstream [build guide](https://github.com/mikebrady/shairport-sync/blob/master/BUILD.md), [configuration options](https://github.com/mikebrady/shairport-sync/blob/master/CONFIGURATION%20FLAGS.md), [multiple-instance guide](https://github.com/mikebrady/shairport-sync/blob/master/ADVANCED%20TOPICS/RunningMultipleInstances.md), and [AirPlay 2 compatibility notes](https://github.com/mikebrady/shairport-sync/blob/master/AIRPLAY2.md).

#### Build Shairport Sync and NQPTP on Ubuntu/Debian

These system prerequisites are separate from installing the Homebridge plugin. The commands follow the upstream build guides and compile stdout support into Shairport Sync:

```sh
sudo apt update
sudo apt install --no-install-recommends build-essential git autoconf automake libtool \
  libpopt-dev libconfig-dev libasound2-dev avahi-daemon libavahi-client-dev libssl-dev \
  libsoxr-dev libplist-dev libsodium-dev uuid-dev libgcrypt-dev xxd libplist-utils \
  libavutil-dev libavcodec-dev libavformat-dev

git clone https://github.com/mikebrady/nqptp.git
cd nqptp
autoreconf -fi
./configure --with-systemd-startup
make
sudo make install
sudo systemctl enable --now nqptp
cd ..

git clone https://github.com/mikebrady/shairport-sync.git
cd shairport-sync
autoreconf -fi
./configure --sysconfdir=/etc --with-soxr --with-avahi --with-ssl=openssl \
  --with-systemd-startup --with-airplay-2 --with-stdout
make
sudo make install
sudo systemctl disable --now shairport-sync
sudo systemctl enable --now avahi-daemon
```

The plugin starts Shairport Sync itself once per configured speaker, so leave the single default Shairport Sync service disabled. Keep NQPTP and Avahi running as system services. Verify `shairport-sync -V` reports AirPlay 2/FFmpeg support and `shairport-sync -h` lists `stdout`. Debian 13 and Ubuntu 24.10 or later may need the extra `systemd-dev` package; check the upstream build guide for the cautions about that package. On a host firewall, allow mDNS and LAN traffic to the per-speaker AirPlay ports and the Homebridge host's dynamic HTTP audio port; allow UDP 319/320 for NQPTP.

In Homebridge Config UI, set **Shairport Sync AirPlay 2 executable** if the binary is not on the service PATH. The plugin creates a private temporary config per speaker and removes it at shutdown. It expects NQPTP and Avahi to be system services; it does not install or configure them.

Shairport Sync notes that AirPlay 2 timing may be unreliable inside virtual machines, although its `stdout` output path can work better than sending sound to a virtual ALSA/PipeWire device. A bridged Linux VM is necessary for multicast discovery, but actual timing and playback still need hardware validation.

Shairport Sync receivers appear separately from the Homebridge bridge in Apple Home. In Home settings, enable **Allow Speaker & TV Access** for your network, then choose **Add Accessory → More Options** and select each Shairport Sync speaker. The Homebridge bridge accessories provide HomeKit speaker controls; the Shairport Sync entries are the actual AirPlay 2 targets. Shairport Sync documents this [Home app pairing flow](https://github.com/mikebrady/shairport-sync/blob/master/ADDINGTOHOME.md).

The plugin uses the HAP Smart Speaker service approach used by [homebridge-alexa-player](https://github.com/BewhiskeredBard/homebridge-alexa-player) for bridged Home app controls. That project is MIT licensed; this plugin does not copy its source. Its README also notes that Apple Home may limit speaker volume controls in the accessory card; the plugin publishes HAP volume and mute characteristics, but the Home app's visible controls should be verified on the iOS version in use. Its Alexa integration is not an AirPlay receiver.

The audio path decodes realtime and buffered AirPlay audio and converts it to stereo PCM for Google Cast. The AirPlay receivers are separate accessories in Apple Home from the Homebridge bridge controls. Google Cast playback is a separate network stream and does not preserve AirPlay group clock synchronization, Dolby Atmos, high-definition lossless rates, or full AirPlay remote control. Shairport Sync also does not support AirPlay 2 from Windows iTunes or older macOS versions; its complete [AirPlay 2 limits](https://github.com/mikebrady/shairport-sync/blob/master/AIRPLAY2.md#what-does-not-work) apply.

The current HomeKit bridge requires only a local network connection for pairing and accessory controls; these do not require an Apple Home hub. Remote access while away, automations that require a hub, and Apple Home hub features do require a HomePod or Apple TV configured as a home hub.

## Installation

Install the current public GitHub version on the Linux Homebridge host with:

```sh
sudo npm install -g git+https://github.com/kahleelio/homebridge-google-cast-speaker.git#main
```

The package builds itself during installation. Restart Homebridge and add the **Google Cast Speakers** platform in the Config UI. Pair the Homebridge bridge with the Home app using its setup code.

## Configuration

The configuration form supports automatic discovery, manual speaker entries, Cast port, stable IDs, HTTP audio IPv4 override, Shairport Sync executable path, volume sync, and logging. No household addresses or speaker names are embedded in this public repository. Add speakers in Config UI by entering their display name, reachable IPv4 address, Cast port, and stable identifier. Automatic discovery can add reachable speakers without manual addresses.

Choose a stable ID once and keep it when changing the device name or IP. Each speaker gets its own HomeKit accessory and a deterministic locally administered AirPlay MAC derived from that ID.

## Development

Requires Node.js 20, 22, or 24 and npm.

```sh
npm install
npm run build
npm test
```

Tests cover stable IDs and AirPlay device IDs, IPv4 override validation, live WAV streaming, and Shairport Sync AirPlay 2 configuration generation. They do not replace hardware testing. Discovery, live Cast commands, AirPlay pairing, receiver process lifecycle against a real Shairport Sync binary, and complete audio playback have not been tested against physical devices.

## License

MIT for this plugin. Shairport Sync is a separately installed GPL-2.0 project and remains an external executable; see its upstream license.
