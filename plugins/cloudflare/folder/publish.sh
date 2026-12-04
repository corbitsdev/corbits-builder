#!/bin/sh
# Publishes this app to Cloudflare the way Builder publishes it, with wrangler and the Cloudflare
# account it is signed in to. README.md beside this file says more.
set -euf
# Nothing waits for an answer, so wrangler never stops to ask a question.
exec </dev/null

HERE=$(cd -P -- "$(dirname -- "$0")" >/dev/null && pwd)
WRANGLER=${WRANGLER:-npx --yes wrangler@4.170.0}

# Reads NAME=value lines into setting_NAME, each value literal to the end of its line. Empty lines
# and lines starting with # say nothing.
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

# The folder sits two levels below the app's root, where wrangler.jsonc is.
cd -P -- "$HERE/../.."
# wrangler finds the database Builder made by this name, so wrangler.jsonc has to give it. Under
# another name it would make a new, empty database.
if [ -n "$DATABASE" ] && ! grep -q "\"database_name\": *\"$DATABASE\"" wrangler.jsonc; then
  printf '%s\n' "wrangler.jsonc: give the database in d1_databases \"database_name\": \"$DATABASE\"" >&2
  exit 2
fi
sh -c "${setting_PUBLISH_INSTALL-}"
sh -c "${setting_PUBLISH_BUILD-}"

# Builder never serves source maps, which would show anyone the app's source.
if [ -n "$ASSETS" ]; then printf '*.map\n' >"$ASSETS/.assetsignore"; fi

# The database is readied before the new version goes up, so it never answers on an old schema.
if [ -n "$DATABASE" ]; then
  $WRANGLER d1 info "$DATABASE" >/dev/null 2>&1 || $WRANGLER d1 create "$DATABASE"
  $WRANGLER d1 migrations apply "$DATABASE" --remote
fi
# The built worker goes up as it is, as Builder sends it, so wrangler does not bundle it again.
$WRANGLER deploy --no-bundle --var NODE_ENV:production
