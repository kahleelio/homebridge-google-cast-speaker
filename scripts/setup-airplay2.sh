#!/usr/bin/env bash
set -Ee -o pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run this once from a Linux administrator account with root privileges. Do not run Homebridge itself as root." >&2
  exit 1
fi
if [[ "$(uname -s)" != "Linux" ]]; then
  echo "This setup script supports Linux only." >&2
  exit 1
fi
if ! command -v apt-get >/dev/null 2>&1 || [[ ! -r /etc/os-release ]]; then
  echo "This setup script supports Debian and Ubuntu systems with apt." >&2
  exit 1
fi

. /etc/os-release
case "$ID:$ID_LIKE" in
  debian:*|ubuntu:*|*:debian*) ;;
  *) echo "This setup script supports Debian and Ubuntu only (detected: $PRETTY_NAME)." >&2; exit 1 ;;
esac
if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemd is required to run NQPTP as a restricted system service." >&2
  exit 1
fi

BUILD_DIR="$(mktemp -d /tmp/homebridge-cast-airplay2.XXXXXX)"
trap 'rm -rf "$BUILD_DIR"' EXIT
JOBS="$(getconf _NPROCESSORS_ONLN 2>/dev/null || printf '1')"

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  build-essential git autoconf automake libtool pkg-config \
  libpopt-dev libconfig-dev avahi-daemon libavahi-client-dev libssl-dev \
  libsoxr-dev libplist-dev libsodium-dev uuid-dev libgcrypt-dev xxd libplist-utils \
  libavutil-dev libavcodec-dev libavformat-dev

git clone --depth 1 https://github.com/mikebrady/nqptp.git "$BUILD_DIR/nqptp"
cd "$BUILD_DIR/nqptp"
autoreconf -fi
./configure --prefix=/usr/local
make -j"$JOBS"
make install

NQPTP_BIN="$(command -v nqptp)"
cat > /etc/systemd/system/nqptp.service <<EOF
[Unit]
Description=NQPTP -- Not Quite PTP
Wants=network-online.target
After=network.target network-online.target
Before=shairport-sync.service

[Service]
ExecStart=$NQPTP_BIN
DynamicUser=yes
LimitRTPRIO=6
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF

git clone --depth 1 https://github.com/mikebrady/shairport-sync.git "$BUILD_DIR/shairport-sync"
cd "$BUILD_DIR/shairport-sync"
autoreconf -fi
./configure --prefix=/usr/local --sysconfdir=/etc \
  --with-soxr --with-avahi --with-ssl=openssl --with-airplay-2 --with-stdout \
  --with-metadata --with-metadata-multicast
make -j"$JOBS"
make install

SHairport_VERSION="$(shairport-sync -V 2>&1 || true)"
SHairport_HELP="$(shairport-sync -h 2>&1 || true)"
if ! grep -qiE 'AirPlay ?2' <<<"$SHairport_VERSION"; then
  echo "The Shairport Sync build did not report AirPlay 2 support." >&2
  echo "$SHairport_VERSION" >&2
  exit 1
fi
if ! grep -qi 'stdout' <<<"$SHairport_HELP"; then
  echo "The Shairport Sync build does not report the stdout PCM backend." >&2
  exit 1
fi
if ! grep -qi 'metadata' <<<"$SHairport_VERSION"; then
  echo "The Shairport Sync build does not report metadata support, which is required to gate Cast playback to an active AirPlay session." >&2
  echo "$SHairport_VERSION" >&2
  exit 1
fi

systemctl disable --now shairport-sync.service >/dev/null 2>&1 || true
systemctl daemon-reload
systemctl enable --now avahi-daemon.service nqptp.service
systemctl is-active --quiet avahi-daemon.service
systemctl is-active --quiet nqptp.service

echo "AirPlay 2 prerequisites are ready."
echo "Shairport Sync: $(command -v shairport-sync)"
echo "Avahi and NQPTP are enabled. Leave the standalone Shairport Sync service disabled."
