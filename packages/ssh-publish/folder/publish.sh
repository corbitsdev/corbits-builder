#!/bin/sh
# Publishes this app to a Debian or Ubuntu server over SSH, the same way Builder does. It can also
# say whether the app runs there, or take it down and keep its data. See README.md in this folder.
set -euf
exec </dev/null

HERE=$(cd -P -- "$(dirname -- "$0")" >/dev/null && pwd)
# This folder is two levels below the app's root.
APP_DIR=$(cd -P -- "$HERE/../.." >/dev/null && pwd)
SSH=${SSH:-ssh -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new}
REPORT=
URL=

say() { printf '%s\n' "$*" >&2; }

# Reads NAME=value lines into setting_NAME. The value is everything after the first "=", taken as
# it is. Empty lines and lines that start with # are skipped.
read_settings() {
  [ -f "$1" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case $line in '' | '#'*) continue ;; esac
    name=${line%%=*}
    case $name in "$line" | '' | [0-9]* | *[!A-Za-z0-9_]*)
      say "$1: not a NAME=value line: $line"
      exit 2
      ;;
    esac
    eval "setting_$name=\${line#*=}"
  done <"$1"
}
setting() { eval "printf '%s' \"\${setting_$1-}\""; }

# The last value the server reported for a key.
field() { printf '%s\n' "$REPORT" | sed -n "s/^$1=//p" | tail -n 1; }

# Prints the report Builder's tools read: what the server reported, then code= and url=. Exits 0
# only when the code is ok.
finish() {
  printf '%s\n' "$REPORT" | grep -E '^[a-z0-9_]+=' | grep -Ev '^(code|stage)=' || true
  printf 'code=%s\nurl=%s\n' "$1" "$URL"
  if [ "$1" = ok ]; then exit 0; fi
  exit 1
}

quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

# Runs a server script the way Builder does: lib.sh and then the script, given to /bin/sh -c, with
# the arguments quoted for the server's shell. Keeps what the script printed. Every script prints
# a code, so if there is none the server could not be reached.
remote() {
  script=$1
  shift
  command="/bin/sh -c $(quote "$(
    cat "$HERE/remote/lib.sh"
    echo
    cat "$HERE/remote/$script.sh"
  )") builder"
  for arg in "$@"; do command="$command $(quote "$arg")"; done
  REPORT=$($SSH "$SERVER" "$command") || true
  CODE=$(field code)
  if [ -z "$CODE" ]; then CODE=unreachable; fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -d ' ' -f 1
}

# A later file wins. .env is the person's own and beats settings, and nothing beats the pins.
read_settings "$HERE/settings"
read_settings "$HERE/.env"
read_settings "$HERE/bun.pins"
APP=$(setting PUBLISH_APP)
SERVER=$(setting PUBLISH_SERVER)
case $SERVER in
  ssh://*)
    host=${SERVER#ssh://}
    host=${host#*@}
    host=${host%:*}
    ;;
  *)
    host=${SERVER#*@}
    case $host in *:*) host="[$host]" ;; esac
    ;;
esac
URL=http://$host/
{ [ -n "$APP" ] && [ -n "$SERVER" ]; } || finish not_publishable

case ${1:-publish} in
  status)
    remote status "$APP"
    if [ "$CODE" = ok ] && [ "$(field holder)" = other ]; then finish other_app_present; fi
    finish "$CODE"
    ;;
  unpublish)
    say "Taking the app down on $SERVER; its data stays."
    remote unpublish "$APP"
    finish "$CODE"
    ;;
  publish) ;;
  *)
    say "Usage: sh $0 [publish|status|unpublish]"
    exit 2
    ;;
esac

INSTALL=$(setting PUBLISH_INSTALL)
BUILD=$(setting PUBLISH_BUILD)
START=$(setting PUBLISH_START)
PORT=$(setting PUBLISH_PORT)
DATA=$(setting PUBLISH_DATA)
{ [ -n "$INSTALL" ] && [ -n "$BUILD" ] && [ -n "$START" ] && [ -n "$PORT" ]; } ||
  finish not_publishable
BUN_VERSION=$(setting BUN_VERSION)
ARCHES=$(setting BUN_ARCHES)

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# Sends the app the way Builder saves it, without installed packages, build output, environment
# files, keys or local databases.
(
  cd "$APP_DIR"
  find . \( -type d \( -iname node_modules -o -iname dist -o -iname .git -o -iname .builder \
    -o -iname .scratch -o -iname .inputs \) -prune \) -o \( -type f ! \( \
    -iname '.env*' -o -iname .npmrc -o -iname .dev.vars \
    -o -iname '*.db' -o -iname '*.db-wal' -o -iname '*.db-shm' -o -iname '*.pem' -o -iname '*.key' \
    -o -iname '*.p12' -o -iname '*.sqlite*' \) -print \)
) | LC_ALL=C sort >"$TMP/files"
(cd "$APP_DIR" && COPYFILE_DISABLE=1 tar -c -f - --format=ustar -T "$TMP/files") >"$TMP/app.tar" ||
  finish unexpected

say "Looking at $SERVER"
remote check "$APP" "$BUN_VERSION" $ARCHES
[ "$CODE" = ok ] || finish "$CODE"
arch=
for pinned in $ARCHES; do
  if [ "$pinned" = "$(field arch)" ]; then arch=$pinned; fi
done
[ -n "$arch" ] || finish unexpected

if [ "$(field prepared)" = no ]; then
  runtime=none
  : >"$TMP/bun"
  if [ "$(field bun)" = no ]; then
    pin=$(setting "BUN_$arch")
    asset=${pin%% *}
    say "Fetching Bun $BUN_VERSION for $arch"
    curl -fsSL -o "$TMP/bun.zip" \
      "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/$asset.zip" ||
      finish runtime_download_failed
    [ "$(sha256 <"$TMP/bun.zip")" = "${pin#* }" ] || finish runtime_download_failed
    unzip -p "$TMP/bun.zip" "$asset/bun" >"$TMP/bun" || finish runtime_download_failed
    runtime=$(sha256 <"$TMP/bun")
  fi
  say "Readying the server for the app"
  remote prepare "$APP" "$BUN_VERSION" "$runtime" <"$TMP/bun"
  case $CODE in
    ok) ;;
    runtime_mismatch) finish runtime_download_failed ;;
    *) finish "$CODE" ;;
  esac
fi

say "Sending the app to $SERVER"
remote release "$APP" 900 "$INSTALL" "$BUILD" "$START" "$PORT" $DATA <"$TMP/app.tar"
if [ "$CODE" = app_not_built ]; then
  say "The end of what the $(field step) printed on the server:"
  $SSH "$SERVER" "tail -n 40 /srv/builder/logs/$(quote "$(field release)").log" >&2 || true
fi
[ "$CODE" = ok ] || finish "$CODE"
if [ "$(field unchanged)" = yes ]; then say "The server already runs this app as it is now."; fi

if ! curl -s -o /dev/null --max-time 10 --retry 2 --retry-connrefused --retry-delay 3 "$URL"; then
  finish unreachable_from_outside
fi
finish ok
