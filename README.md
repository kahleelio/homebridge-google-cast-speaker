# homebridge-google-cast-speaker

Homebridge platform plugin that exposes Google Cast speakers as individual HomeKit Smart Speaker accessories and advertises an experimental AirPlay 1 receiver for each configured speaker.

## Current status

This is an early implementation. Cast connection, media receiver launch, HomeKit media state, play/pause, mute, and volume controls are implemented. Automatic discovery uses `_googlecast._tcp`; static IP entries are also supported. A bounded PCM-to-WAV HTTP path is wired to Cast LOAD. Hardware control and AirPlay audio forwarding have **not** been validated on physical Google Home Minis.

AirPlay is limited by the receiver library: it implements AirPlay 1/RAOP and produces decoded 44.1 kHz PCM, but does not implement buffered audio stream type 103. It does not receive AirPlay 2 realtime audio type 96. Its receiver advertises cleartext only (`et=0`); encrypted AirPlay senders are not supported. The advertised receiver therefore will not work with many current Apple senders. Apple Music, Podcasts, Apple TV, Spotify, and iOS audio compatibility are not claimed. AirPlay 2, protected media, and pairing are not implemented. The AirPlay advertisement is experimental, not a supported general-purpose receiver. The upstream project's current receiver/sender matrix and limitations are documented [here](https://github.com/sonn-audio/node-airplay#limits).

AirPlay 2 receiving cannot be enabled by changing a setting on this Node receiver: its upstream implementation is AirPlay 2 sender only. A separate native receiver such as Shairport Sync can be built with AirPlay 2 support on supported Linux systems, but replacing this receiver requires a native process integration, audio IPC, per-speaker service discovery, and testing that are not included in this version. The upstream describes its AirPlay 2 build and platform limitations [here](https://github.com/mikebrady/shairport-sync/blob/master/CONFIGURATION%20FLAGS.md#airplay-2-or-airplay).

The current HomeKit bridge requires only a local network connection for pairing and accessory controls; these do not require an Apple Home hub. Remote access while away, automations that require a hub, and Apple Home hub features do require a HomePod or Apple TV configured as a home hub.

## Installation

Install in Homebridge's plugin manager by searching for `homebridge-google-cast-speaker`, or run:

```sh
npm install -g homebridge-google-cast-speaker
```

Restart Homebridge and add the **Google Cast Speakers** platform in the Config UI. Pair the Homebridge bridge with the Home app using its setup code.

## Configuration

The configuration form supports automatic discovery, manual speaker entries, Cast port, stable IDs, IPv4 override for the HTTP audio stream, volume sync, and logging. The RAOP receiver itself listens on all interfaces; Bonjour advertisements suppress IPv6 but can reflect multiple IPv4 interfaces. No household addresses or speaker names are embedded in this public repository. Add speakers in Config UI by entering their display name, reachable IPv4 address, Cast port, and stable identifier. Automatic discovery can add reachable speakers without manual addresses.

Choose a stable ID once and keep it when changing the device name or IP. Each speaker gets its own HomeKit accessory and a deterministic locally administered AirPlay MAC derived from that ID.

## Development

Requires Node.js 20, 22, or 24 and npm.

```sh
npm install
npm run build
npm test
```

Tests cover stable IDs, stable MAC properties, and IPv4 override validation. They do not replace hardware testing. Discovery and live Cast state need a reachable Cast device; AirPlay requires same-LAN client access and protocol support listed above.

## License

MIT for this plugin. The AirPlay receiver dependency is Apache-2.0; see its license and notice in the installed package.
