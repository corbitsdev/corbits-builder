# Shared by every server script. Builder sends this file with the script's own text after it, and
# /bin/sh runs the two as root with the parameters as quoted arguments. A script prints only
# key=value lines on standard output, and the last one is code=<code>. Output from the commands
# it runs goes to a log or is dropped, so the tool never sees it.
set -eu
umask 022
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
cd /

ROOT=/srv/builder
BUN_HOME=/opt/builder
UNIT_FILE=/etc/systemd/system/builder-app.service
MARKER=$ROOT/project
LOCK=$ROOT/lock
UNIT=builder-app
BUN=$BUN_HOME/bun/bin/bun
APP_USER=builder
NL='
'

STAGE=script
DONE=
say() { printf '%s=%s\n' "$1" "$2"; }
finish() {
  DONE=1
  say code "$1"
  exit 0
}
# When a step fails and the script did not say why, it ends as unexpected and names its stage.
unexpected() {
  say step "$STAGE"
  finish unexpected
}
trap 'if [ -z "$DONE" ]; then say step "$STAGE"; say code unexpected; fi' EXIT

# Takes the server's lock for the rest of this script. If another script that changes the server
# has it, this one ends as busy. The lock is needed because a release the tool stopped waiting for
# may still be running. Two releases at once would each treat the other as the previous release,
# and one could move the data while the other uses it. The app's commands run without the lock, so
# nothing the app leaves running can keep it held.
hold() {
  exec 9>>"$LOCK"
  flock -n 9 || finish busy
}

# The tool checks every parameter before it sends it, so a value with the wrong shape here did not
# come from the tool.
valid() {
  case $1 in *"$NL"*) return 1 ;; esac
  printf '%s\n' "$1" | grep -Eqx -- "$2"
}
need() {
  valid "$1" "$2" || finish invalid_parameter
}
need_command() {
  case $1 in "" | *"$NL"*) finish invalid_parameter ;; esac
}

PROJECT_SHAPE='[A-Za-z0-9-]{1,64}'
VERSION_SHAPE='[0-9]+\.[0-9]+\.[0-9]+'

# Whose app the server holds: no app (none), this project's (this) or another project's (other).
holder() {
  if [ ! -f "$MARKER" ]; then
    echo none
  elif [ "$(cat "$MARKER")" = "$1" ]; then
    echo this
  else
    echo other
  fi
}

# The name of the release that current points at. Prints nothing when there is none.
current_release() {
  if [ -L "$ROOT/current" ]; then basename "$(readlink "$ROOT/current")"; fi
}

# Does the app give any HTTP response on port 80 of this machine?
answers() {
  [ -x "$BUN" ] || return 1
  "$BUN" -e 'try { await fetch("http://127.0.0.1:80/", { redirect: "manual", signal: AbortSignal.timeout(3000) }); } catch { process.exit(1); }' >/dev/null 2>&1
}

# Waits up to a minute for the app to answer. The tool's time limit has room for two such waits.
wait_answering() {
  tries=0
  until_time=$(($(date +%s) + 60))
  while [ "$tries" -lt 60 ] && [ "$(date +%s)" -lt "$until_time" ]; do
    if answers; then return 0; fi
    tries=$((tries + 1))
    sleep 1
  done
  return 1
}
