# Looks at the server without changing anything and says whether this project's app can go on it:
# Debian 11 or later or Ubuntu 20 or later, with systemd, on a processor a Bun build is pinned for,
# holding no other app, with port 80 free or the app's own, and room to build. When it can, it
# reports the processor, whether the server has the runtime and whether it is prepared.
# Arguments: the project id, the Bun version a prepared server runs, then each processor a Bun build
# is pinned for.
PROJECT=${1-}
BUN_VERSION=${2-}
need "$PROJECT" "$PROJECT_SHAPE"
need "$BUN_VERSION" "$VERSION_SHAPE"
shift 2
for pinned in "$@"; do need "$pinned" '[A-Za-z0-9_]{1,20}'; done

# Below this a release's install and build are likely to fill the disk.
MIN_FREE_MB=1024

STAGE=look
os=
os_version=
if [ -r /etc/os-release ]; then
  os=$(sed -n 's/^ID=//p' /etc/os-release | tr -d '"' | head -n 1)
  os_version=$(sed -n 's/^VERSION_ID=//p' /etc/os-release | tr -d '"' | head -n 1)
fi
arch=$(uname -m)
major=${os_version%%.*}
supported=no
case $os in
  debian) if [ "$major" -ge 11 ] 2>/dev/null; then supported=yes; fi ;;
  ubuntu) if [ "$major" -ge 20 ] 2>/dev/null; then supported=yes; fi ;;
esac
[ -d /run/systemd/system ] || supported=no
known=no
for pinned in "$@"; do
  if [ "$arch" = "$pinned" ]; then known=yes; fi
done
if [ "$supported" = no ] || [ "$known" = no ]; then
  say os "$os"
  say os_version "$os_version"
  say arch "$arch"
  finish unsupported_os
fi

holds=$(holder "$PROJECT")
[ "$holds" != other ] || finish other_app_present

# A listening socket on port 80 (hex 0050), IPv4 or IPv6, that is not the app's own.
listening=$(awk 'NR > 1 && $4 == "0A" { n = split($2, local, ":"); if (local[n] == "0050") print "yes" }' /proc/net/tcp /proc/net/tcp6 2>/dev/null | head -n 1)
if [ -n "$listening" ] && ! systemctl is-active --quiet "$UNIT" 2>/dev/null; then
  finish port_80_taken
fi

where=$ROOT
[ -d "$where" ] || where=/
free=$(df -Pk "$where" | awk 'NR == 2 { print int($4 / 1024) }')
case $free in '' | *[!0-9]*) unexpected ;; esac
if [ "$free" -lt "$MIN_FREE_MB" ]; then
  say disk_free_mb "$free"
  finish disk_full
fi

say arch "$arch"
if [ -x "$BUN_HOME/bun-$BUN_VERSION/bin/bun" ]; then bun=yes; else bun=no; fi
say bun "$bun"
if [ "$holds" = this ] && [ "$bun" = yes ] && [ -f "$UNIT_FILE" ]; then
  say prepared yes
else
  say prepared no
fi
finish ok
