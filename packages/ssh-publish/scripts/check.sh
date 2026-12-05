# Says whether this project's app can go on the server, without changing anything there.
# The server must run Debian 11 or later or Ubuntu 20 or later, with systemd, on a processor that
# has a pinned Bun build. It must hold no other app, port 80 must be free or used by this app, and
# there must be room to build. If all of that is true, it reports the processor, whether the
# server has the Bun runtime and whether it is prepared.
# Arguments: the project id, the Bun version a prepared server runs, then each processor that has
# a pinned Bun build.
PROJECT=${1-}
BUN_VERSION=${2-}
need "$PROJECT" "$PROJECT_SHAPE"
need "$BUN_VERSION" "$VERSION_SHAPE"
shift 2
for pinned in "$@"; do need "$pinned" '[A-Za-z0-9_]{1,20}'; done

# With less free space than this, an install and build will probably fill the disk.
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

# Is anything listening on port 80 (0050 in hex), on IPv4 or IPv6? The app itself does not count.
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
