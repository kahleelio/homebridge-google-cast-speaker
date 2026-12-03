# homebridge-google-cast-speaker

Homebridge platform plugin that exposes Google Cast speakers as individual HomeKit Smart Speaker accessories and runs a separate AirPlay 2 receiver for each configured speaker.

## Current status

This is an early implementation. Cast connection, HomeKit media state, play/pause/stop, mute, and volume controls are implemented. Each HomeKit media command refreshes the current Cast app session before sending its command, so controls do not depend on the background polling interval or a session that was active at Homebridge startup. When joining an app that is already playing, the plugin requests an immediate Cast media status snapshot. Automatic discovery uses `_googlecast._tcp`; static IP entries are also supported. Each configured speaker has an AirPlay receiver. The plugin ignores idle PCM and issues Cast LOAD only after Shairport Sync reports an active AirPlay play session and audio arrives. It then captures 48 kHz signed 16-bit stereo PCM and serves it as a bounded HTTP WAV live stream. Hardware control and AirPlay 2 playback have **not** been validated end to end on physical Google Home Minis.

### Sending SiriusXM audio

SiriusXM supports both Google Cast and AirPlay ([SiriusXM instructions](https://www.siriusxm.com/help/AirPlay-on-apple-device)). In the SiriusXM app, choose the plugin's **AirPlay receiver** from the iPhone/iPad AirPlay output list to send audio through this plugin to the configured Google speaker. This receiver is advertised by Shairport Sync and is a separate entry from the bridged Google Cast speaker in Apple Home. Pair the Shairport receiver with Apple Home separately using **Add Accessory → More Options** if you want its AirPlay speaker tile there.

Choosing a Google Home Mini from SiriusXM's **Cast** picker sends audio straight to that Mini and bypasses this plugin. Choose the matching Shairport receiver from the iPhone/iPad AirPlay output list to route AirPlay audio through the plugin instead. The HomeKit speaker tile exposes controls for an active Cast media session; it is not itself an AirPlay or Google Cast destination and cannot start an app with no active media session. Play/pause/stop require the Cast app to expose Google's standard media namespace. Apps that use a private Cast protocol may still play audio but may not accept these remote media commands. The plugin cannot make SiriusXM appear as a Google Cast receiver inside Homebridge.

HomeKit's standard Smart Speaker service does not include track-title or artist fields. Shairport metadata is forwarded to the Cast stream when available, but Apple Home does not show that track metadata on the HomeKit speaker tile.

AirPlay receiving uses the external Shairport Sync project rather than a partial Node protocol implementation. It handles AirPlay 2 pairing, realtime and buffered audio decoding, and multichannel downmix before emitting PCM. Each configured Cast speaker gets its own Shairport Sync process, explicit stable AirPlay device ID derived from the configured stable speaker ID, network port and NQPTP clock name. The receiver binds to the selected IPv4 interface. Shairport Sync advertises each receiver through Avahi; the plugin does not duplicate those AirPlay advertisements.

### AirPlay 2 prerequisite

The Homebridge host must run Linux with Shairport Sync built for AirPlay 2, its `stdout` PCM backend, and metadata UDP support, plus one system NQPTP daemon and Avahi. Shairport Sync must be built with AirPlay 2, FFmpeg, OpenSSL, stdout, metadata, and metadata multicast support; NQPTP must support multiple clients and have exclusive access to timing ports 319 and 320. The plugin starts one Shairport Sync process per speaker, each with its own listening port and NQPTP clock. See the upstream [build guide](https://github.com/mikebrady/shairport-sync/blob/master/BUILD.md), [configuration options](https://github.com/mikebrady/shairport-sync/blob/master/CONFIGURATION%20FLAGS.md), [metadata format](https://github.com/mikebrady/shairport-sync/blob/master/ADVANCED%20TOPICS/Metadata.md), [multiple-instance guide](https://github.com/mikebrady/shairport-sync/blob/master/ADVANCED%20TOPICS/RunningMultipleInstances.md), and [AirPlay 2 compatibility notes](https://github.com/mikebrady/shairport-sync/blob/master/AIRPLAY2.md).

#### One-time AirPlay 2 setup on Ubuntu/Debian

The plugin package includes a setup script that fetches the upstream Shairport Sync and NQPTP sources, installs build dependencies, compiles the AirPlay 2 PCM receiver with metadata support, and enables Avahi and NQPTP as system services. It automates the build and service setup; run it once from a Linux administrator account. If you ran an older version of the script, rerun the updated script once so Shairport Sync includes metadata support. The Homebridge service account should remain unprivileged because NQPTP needs system-level access to UDP ports 319 and 320.

For this Homebridge installation, switch from the homebridge account to your Linux administrator account, then run:

    sudo bash /opt/homebridge/lib/node_modules/homebridge-google-cast-speaker/scripts/setup-airplay2.sh

If your global npm package directory differs, get it from the Homebridge account with npm root -g and substitute that directory in the script path. The script supports Debian and Ubuntu. It leaves the default standalone Shairport Sync service disabled because the plugin launches one receiver process per speaker. On a host firewall, allow mDNS and LAN traffic to the per-speaker AirPlay ports and Homebridge's dynamic HTTP audio port, and allow UDP 319/320 for NQPTP.
In Homebridge Config UI, set **Shairport Sync AirPlay 2 executable** if the binary is not on the service PATH. The plugin creates a private temporary config per speaker and removes it at shutdown. The bundled setup script installs NQPTP and Avahi as system services; the plugin starts and manages Shairport Sync processes per speaker.

Shairport Sync notes that AirPlay 2 timing may be unreliable inside virtual machines, although its `stdout` output path can work better than sending sound to a virtual ALSA/PipeWire device. A bridged Linux VM is necessary for multicast discovery, but actual timing and playback still need hardware validation.

Shairport Sync receivers appear separately from the Homebridge bridge in Apple Home. In Home settings, enable **Allow Speaker & TV Access** for your network, then choose **Add Accessory → More Options** and select each Shairport Sync speaker. The Homebridge bridge accessories provide HomeKit speaker controls; the Shairport Sync entries are the actual AirPlay 2 targets. Shairport Sync documents this [Home app pairing flow](https://github.com/mikebrady/shairport-sync/blob/master/ADDINGTOHOME.md).

The plugin uses the HAP Smart Speaker service approach used by [homebridge-alexa-player](https://github.com/BewhiskeredBard/homebridge-alexa-player) for bridged Home app controls. That project is MIT licensed; this plugin does not copy its source. The HomeKit Smart Speaker service exposes playback state, play/pause/stop, volume, and mute, but it has no standard track-title or artist characteristic. Track metadata received from Shairport is included in the Cast media LOAD when available; Apple Home's speaker tile cannot display that metadata through this HAP service. Home app controls vary by iOS version, and some versions expose volume in fewer places than play/pause. Its Alexa integration is not an AirPlay receiver.

The AirPlay receiver advertisements stay available so you can choose a speaker from iOS. The plugin maintains a Cast control connection for HomeKit controls and status, but it does not launch a Cast media receiver or send audio while AirPlay is idle. It loads the live Cast stream only for an active AirPlay play session, pauses for AirPlay pause, reloads on resume, and stops on session end. Google Cast playback is a separate network stream and does not preserve AirPlay group clock synchronization, Dolby Atmos, high-definition lossless rates, or full AirPlay remote control. Shairport Sync also does not support AirPlay 2 from Windows iTunes or older macOS versions; its complete [AirPlay 2 limits](https://github.com/mikebrady/shairport-sync/blob/master/AIRPLAY2.md#what-does-not-work) apply.

The current HomeKit bridge requires only a local network connection for pairing and accessory controls; these do not require an Apple Home hub. Remote access while away, automations that require a hub, and Apple Home hub features do require a HomePod or Apple TV configured as a home hub.

## Installation and updates

The Homebridge Config UI [**Plugins** screen](https://github.com/homebridge/homebridge-config-ui-x#plugin-screen) installs and updates plugins distributed through npm. This repository now includes a GitHub Actions release workflow: after the package has its initial npm publication and the npm package is configured to trust this repository's `publish.yml` workflow, publishing a GitHub Release runs the build and tests and publishes that version to npm. Homebridge Config UI can then install and update it from **Plugins**.

The first npm publication and npm trusted-publisher setup require the npm package owner's account. GitHub-only commits do not publish to npm or appear as Homebridge UI updates. The release workflow expects a GitHub release tag such as `v1.0.4` to match the version in `package.json`.

After the npm package is available, open Homebridge Config UI → **Plugins**, search for **Google Cast Speaker**, and install it there. Then add the **Google Cast Speakers** platform in the Config UI and pair the Homebridge bridge with Apple Home using its setup code. The plugin includes its compiled runtime and Linux setup script, so installing the npm package does not need TypeScript. The one-time AirPlay 2 system setup above still requires a Linux administrator because it installs OS packages and enables system services.

## Configuration

The configuration form supports automatic discovery, manual speaker entries, Cast port, stable IDs, HTTP audio IPv4 override, Shairport Sync executable path, volume sync, and logging. No household addresses or speaker names are embedded in this public repository. Add speakers in Config UI by entering their display name, reachable IPv4 address, Cast port, and stable identifier. Automatic discovery can add reachable speakers without manual addresses.

Plugin events are written through Homebridge's logger. At the default `info` level, logs include startup and shutdown, discovered and registered speakers, Cast connections and playback-state changes, HomeKit control requests and results, volume and mute synchronization, AirPlay session lifecycle, and audio-stream connections or failures. Set **Logging level** to `debug` to include Cast command details, track metadata, and Shairport Sync diagnostics. Starting the plugin opens the AirPlay receiver and Cast status/control connection, but does not start Cast playback; audio is loaded onto Cast only after an AirPlay session supplies audio.

Choose a stable ID once and keep it when changing the device name or IP. Each speaker gets its own HomeKit accessory and a deterministic locally administered AirPlay MAC derived from that ID.

## Development

Requires Node.js 20, 22, or 24 and npm.

```sh
npm install
npm run build
npm test
```

Tests cover stable IDs and AirPlay device IDs, IPv4 override validation, live WAV streaming, Shairport metadata event parsing and playback gating, Cast metadata payloads, and Shairport Sync configuration generation. They do not replace hardware testing. Discovery, live Cast commands, AirPlay pairing, receiver process lifecycle against a real Shairport Sync binary, and complete audio playback have not been tested against physical devices.

## License

MIT for this plugin. Shairport Sync is a separately installed GPL-2.0 project and remains an external executable; see its upstream license.
