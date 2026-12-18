#!/bin/sh
# Publishes this app to Cloudflare the same way Builder does, with wrangler and the Cloudflare
# account wrangler is signed in to. See README.md in this folder.
set -euf
# With no input to read, wrangler never stops to ask a question.
exec </dev/null

HERE=$(cd -P -- "$(dirname -- "$0")" >/dev/null && pwd)
WRANGLER=${WRANGLER:-npx --yes wrangler@4.170.0}

# Reads NAME=value lines into setting_NAME. The value is everything after the first "=", taken as
# it is. Empty lines and lines that start with # are skipped.
while IFS= read -r line || [ -n "$line" ]; do
  case $line in '' | '#'*) continue ;; esac
  name=${line%%=*}
  case $name in "$line" | '' | [0-9]* | *[!A-Za-z0-9_]*)
    printf '%s\n' "settings: not a NAME=value line: $line" >&2
    exit 2
    ;;
  esac
  eval "setting_$name=\${line#*=}"
done <"$HERE/settings"
ASSETS=${setting_PUBLISH_ASSETS-}
DATABASE=${setting_PUBLISH_DATABASE-}

# This folder is two levels below the app's root, where wrangler.jsonc is.
cd -P -- "$HERE/../.."
# wrangler finds the database Builder made by this name, so wrangler.jsonc must use the same
# name. With another name wrangler would make a new, empty database.
if [ -n "$DATABASE" ] && ! grep -q "\"database_name\": *\"$DATABASE\"" wrangler.jsonc; then
  printf '%s\n' "wrangler.jsonc: give the database in d1_databases \"database_name\": \"$DATABASE\"" >&2
  exit 2
fi
sh -c "${setting_PUBLISH_INSTALL-}"
sh -c "${setting_PUBLISH_BUILD-}"

# Builder never serves source maps, because they would show anyone the app's source.
if [ -n "$ASSETS" ]; then printf '*.map\n' >"$ASSETS/.assetsignore"; fi

# The database is made ready first, so the new version never runs against an old schema.
if [ -n "$DATABASE" ]; then
  $WRANGLER d1 info "$DATABASE" >/dev/null 2>&1 || $WRANGLER d1 create "$DATABASE"
  $WRANGLER d1 migrations apply "$DATABASE" --remote
fi
# The worker is already built. It goes up as it is, the way Builder sends it, with no second bundle.
$WRANGLER deploy --no-bundle --var NODE_ENV:production
