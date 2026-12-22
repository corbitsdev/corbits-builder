#!/bin/sh
# Says whether the server runs the saved version. Run it on the server, as root:
#   ssh -F ~/.host/ssh/config <name> 'sh -s' -- <saved version> [address] < .skills/deploy/live.sh
# It reads the version marker each publish writes into its release, checks the running app started
# from that release, and opens the address from the server (http://127.0.0.1/ when none is given).
# Exits 1 with what is wrong.
version=$1
address=${2:-http://127.0.0.1/}
[ -n "$version" ] || { echo "usage: live.sh <saved version> [address]"; exit 2; }
wrong=0

current=$(readlink -f /srv/builder/current 2>/dev/null)
if [ -z "$current" ] || [ ! -d "$current" ]; then
  echo "NOT LIVE: nothing is published on this server (/srv/builder/current is missing)"
  exit 1
fi
marker=$(cat "$current/.builder-version" 2>/dev/null)
if [ "$marker" != "$version" ]; then
  echo "NOT LIVE: the current release holds version ${marker:-unknown}, not the saved version $version"
  wrong=1
fi

if [ -d /run/systemd/system ]; then
  if ! systemctl is-active --quiet builder-app; then
    echo "NOT LIVE: builder-app is not running"
    wrong=1
  else
    pid=$(systemctl show -p MainPID --value builder-app)
    running=$(readlink -f "/proc/$pid/cwd" 2>/dev/null)
    if [ "$running" != "$current" ]; then
      echo "NOT LIVE: the running app started from ${running:-unknown}, not the current release; restart builder-app"
      wrong=1
    fi
  fi
fi

code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$address")
case $code in
  [23]??) echo "$address answers $code" ;;
  *) echo "NOT LIVE: $address answers ${code:-nothing}"; wrong=1 ;;
esac

[ "$wrong" = 0 ] && echo "LIVE: the server runs the saved version $version"
exit "$wrong"
