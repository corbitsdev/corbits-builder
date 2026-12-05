# Publishes one release of the app from the tar archive on standard input.
# It unpacks the archive and names the release after its content and settings. If the app already
# runs that release and answers, nothing changes. If not, it links the app's data folders to the
# data kept between releases, then installs and builds as the app's user. After that it stops the
# app, copies the data, points current at the new release and starts it. If the app does not
# answer, it points current back at the previous release, restores the data and starts that one.
# Arguments: the project id, how many seconds the install and the build may take together, the
# install, build and start commands, the port variable, then each data folder.
PROJECT=${1-}
BUILD_SECONDS=${2-}
INSTALL=${3-}
BUILD=${4-}
START=${5-}
PORT_VARIABLE=${6-}
need "$PROJECT" "$PROJECT_SHAPE"
need "$BUILD_SECONDS" '[1-9][0-9]{0,4}'
need_command "$INSTALL"
need_command "$BUILD"
need_command "$START"
need "$PORT_VARIABLE" '[A-Z][A-Z0-9_]*'
shift 6
for data in "$@"; do
  need "$data" '[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*'
  case /$data/ in */./* | */../*) finish invalid_parameter ;; esac
done
built_by=$(($(date +%s) + BUILD_SECONDS))

STAGE=release
[ -d "$ROOT" ] || unexpected
hold
case $(holder "$PROJECT") in
  other) finish other_app_present ;;
  none) unexpected ;;
esac
{ [ -f "$UNIT_FILE" ] && [ -x "$BUN" ] && [ -d "$ROOT/data" ]; } || unexpected

# The release is unpacked here until it has its name. If an earlier run was cut off before that,
# what it left is cleared now, unless it was already pruned as a release that never went live.
RELEASE_DIR=$ROOT/releases/staging
APP=$RELEASE_DIR/app
LOG=$ROOT/logs/staging.log
rm -rf "$RELEASE_DIR"
: >"$LOG"

# Every step before the app stops first prints that it is starting. If the tool call was cancelled
# or cut off, the connection is closed, so the print fails and the release ends at that step.
# After the app stops, the script prints nothing until the new release or the previous one
# answers, so a closed connection cannot end it halfway.
step() {
  STAGE=$1
  say stage "$1"
}

# Removes a release that never went live, except for its log.
discard() {
  rm -rf "$RELEASE_DIR"
  finish "$1"
}

# Runs a script as the app's user, with only the environment it needs and without the lock. Anyone
# may have written the app's source in the archive, so everything that touches those files runs
# here. The worst such a script can do is what the app itself could do when it runs.
as_app() {
  runuser -u "$APP_USER" -- env -i HOME="$ROOT/home" \
    PATH="$BUN_HOME/bun/bin:/usr/local/bin:/usr/bin:/bin" \
    /bin/sh -c "$@" >>"$LOG" 2>&1 9>&-
}

# Runs the install or the build in the app's folder. The tool allows a number of seconds for the
# two together. When they run out, timeout stops the step and everything it started, so the script
# ends inside the tool's own limit. A step that fails or times out reports which it did, and the
# release ends there with nothing switched.
app_step() {
  step "$1"
  left=$((built_by - $(date +%s)))
  if [ "$left" -gt 0 ] &&
    as_app 'cd "$1" && exec timeout -k 10 "$3" /bin/sh -c "$2"' sh "$APP" "$2" "$left"; then
    return 0
  fi
  say step "$1"
  if [ "$(date +%s)" -ge "$built_by" ]; then discard build_timed_out; fi
  discard app_not_built
}

# Root makes the release folder and the two files the unit reads, because those files decide what
# runs with the right to use port 80. The app's user owns only the app folder inside, so it cannot
# change those files or which folder is the app.
step unpack
mkdir -m 755 "$RELEASE_DIR"
printf '%s\n' "$START" >"$RELEASE_DIR/start"
printf '%s=80\n' "$PORT_VARIABLE" >"$RELEASE_DIR/env"
chmod 644 "$RELEASE_DIR/start" "$RELEASE_DIR/env"
mkdir -m 755 "$APP"
chown "$APP_USER:$APP_USER" "$APP"
as_app 'cd "$1" && exec tar -x -f - --no-same-owner --no-same-permissions' \
  sh "$APP" || {
  say step unpack
  discard unexpected
}

# A release's name is the time it went out, then a digest of its settings and of every file's path
# and content. So a release with the same digest is this app as it is now. The app's user, who
# owns the files, takes the digest, so a link in the archive cannot read what that user cannot.
files=$(runuser -u "$APP_USER" -- env -i PATH=/usr/bin:/bin /bin/sh -c \
  'cd "$1" && find . -type f -exec sha256sum {} + | LC_ALL=C sort' sh "$APP" 9>&-)
digest=$(printf '%s\n' "$INSTALL" "$BUILD" "$START" "$PORT_VARIABLE" "$@" "$files" |
  sha256sum | cut -c 1-16)
live=$(current_release)
if [ "${live#*-}" = "$digest" ] && systemctl is-active --quiet "$UNIT" && answers; then
  rm -rf "$RELEASE_DIR" "$LOG"
  say release "$live"
  say unchanged yes
  finish ok
fi
RELEASE=$(date -u +%Y%m%d%H%M%S%3N)-$digest
# A release name is never used twice, because the existing release may be the one that is running.
if [ -e "$ROOT/releases/$RELEASE" ] || [ -L "$ROOT/releases/$RELEASE" ]; then discard unexpected; fi
mv -T "$RELEASE_DIR" "$ROOT/releases/$RELEASE"
mv -T "$LOG" "$ROOT/logs/$RELEASE.log"
RELEASE_DIR=$ROOT/releases/$RELEASE
APP=$RELEASE_DIR/app
LOG=$ROOT/logs/$RELEASE.log
say release "$RELEASE"

# What people entered lives in data, outside every release, and each of the app's data folders is
# a link into it. If the archive has a data folder that data does not have yet, the archive's copy
# fills it. data belongs to the app's user, so this runs as that user too.
step data
as_app '
  set -eu
  app=$1 kept_root=$2
  shift 2
  for data in "$@"; do
    kept=$kept_root/$data
    if [ ! -e "$kept" ] && [ ! -L "$kept" ]; then
      mkdir -p "$kept"
      if [ -d "$app/$data" ] && [ ! -L "$app/$data" ]; then cp -a "$app/$data/." "$kept/"; fi
    fi
    rm -rf "$app/$data"
    mkdir -p "$(dirname "$app/$data")"
    ln -s "$kept" "$app/$data"
  done
' sh "$APP" "$ROOT/data" "$@" || {
  say step data
  discard unexpected
}

app_step install "$INSTALL"
app_step build "$BUILD"

# The copy of the data needs room for itself and 64 MB more for the app's first writes. If the
# disk has less, the release ends here, before the app stops or anything is switched.
step snapshot
data_kb=$(du -sk "$ROOT/data" | awk '{ print $1 }')
free_kb=$(df -Pk "$ROOT" | awk 'NR == 2 { print $4 }')
if [ "$free_kb" -lt $((data_kb + 65536)) ]; then
  say disk_free_mb $((free_kb / 1024))
  discard disk_full
fi

# The app stops before its data is copied. That way a database and its journal are copied at the
# same moment, and never while the app writes to them. On every publish, visitors wait while the
# data is copied and the new release starts. A copy that can be restored is worth that wait.
running=no
if systemctl is-active --quiet "$UNIT"; then running=yes; fi
systemctl stop "$UNIT" || true
SNAPSHOT=$ROOT/snapshots/$RELEASE
rm -rf "$SNAPSHOT.new"
if ! cp -a "$ROOT/data" "$SNAPSHOT.new"; then
  rm -rf "$SNAPSHOT.new"
  if [ "$running" = yes ]; then systemctl start "$UNIT" || true; fi
  say step snapshot
  discard unexpected
fi
mv -T "$SNAPSHOT.new" "$SNAPSHOT"

previous=$(readlink "$ROOT/current" 2>/dev/null || true)
point() {
  ln -sfn "$1" "$ROOT/current.new"
  mv -T "$ROOT/current.new" "$ROOT/current"
}

STAGE=switch
point "releases/$RELEASE"
# Enabling the unit makes an app that was taken down start with the server again. The check below
# tells whether the app came up, so a failed start is rolled back like any other failure.
systemctl enable --quiet "$UNIT"
systemctl restart "$UNIT" || true
if ! wait_answering; then
  STAGE=rollback
  systemctl stop "$UNIT" || true
  # The copy was made for a release that never went live, so it has no other use. Renames on the
  # same filesystem make it the data again. Nothing is copied, so a full disk cannot leave the data
  # half restored. The failed release's data is set aside until the copy is in place, and it is put
  # back if the copy cannot be moved, so the app always has data.
  SET_ASIDE=$ROOT/data.failed.$RELEASE
  restored=no
  if mv -T "$ROOT/data" "$SET_ASIDE"; then
    if mv -T "$SNAPSHOT" "$ROOT/data"; then
      restored=yes
      rm -rf "$SET_ASIDE"
    else
      mv -T "$SET_ASIDE" "$ROOT/data" || true
    fi
  fi
  if [ -n "$previous" ]; then
    point "$previous"
    systemctl start "$UNIT" || true
    if wait_answering; then rolled_back=yes; else rolled_back=no; fi
  else
    rm -f "$ROOT/current"
    rolled_back=none
  fi
  say rolled_back "$rolled_back"
  # If the data was not restored, its copy is still in snapshots for whoever looks at the server.
  [ "$restored" = yes ] || discard rollback_failed
  discard did_not_start
fi

# Keeps the newest three releases and data copies, so an earlier one can be brought back, and the
# newest ten logs. Names start with the time, so the shell lists them oldest first.
STAGE=prune
current=$(current_release)
prune() {
  folder=$1 keep=$2
  set -- "$folder"/*
  extra=$(($# - keep))
  for old in "$@"; do
    [ "$extra" -gt 0 ] || break
    extra=$((extra - 1))
    case ${old##*/} in "$current" | "$current".*) continue ;; esac
    if [ -e "$old" ] || [ -L "$old" ]; then rm -rf "$old"; fi
  done
}
# A release with no copy of the data never went live. It was cut off before the switch.
for old in "$ROOT/releases"/*; do
  name=${old##*/}
  if [ "$name" != "$current" ] && [ ! -e "$ROOT/snapshots/$name" ]; then rm -rf "$old"; fi
done
prune "$ROOT/releases" 3
prune "$ROOT/snapshots" 3
prune "$ROOT/logs" 10
finish ok
