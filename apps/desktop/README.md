# Builder desktop

An Electron shell for macOS. It runs Builder's server as a child process and shows the web interface
in its windows.

```sh
bun run desktop
```

If `apps/web/dist` is missing, this builds the web interface first; after you change the interface,
rebuild it yourself. Then it bundles `src/main.ts` to `dist/main.js` and starts Electron (which
downloads its binary on first run).

To work on the interface, run the web dev server (`bun run --cwd apps/web dev`) and start the app
with `bun run desktop:dev` instead. Its windows load the interface from Vite at
`http://localhost:5173` (or `BUILDER_DESKTOP_UI_URL`), so an edit shows without a rebuild. Vite
forwards `/api` to the server as it does in a browser.

## Server lifecycle

The app never imports the server or reads its data folder. It starts `bun apps/server/src/main.ts`
from this repository with `BUILDER_SINGLE_USER=1` and waits for one of two lines:

- `Builder server is at …`: the app owns this server. Its first window opens that URL, and the
  one-time `local_token` in it signs the window in; later windows share the session cookie. Quitting
  the app shuts the server down, even mid-start.
- `Builder server is already at …`: another process holds the data folder. (The server holds an OS
  lock on `server.lock` until it exits and writes its origin to `server.json`.) The app opens that
  origin and leaves the server running when you quit.

Because the app also sets `BUILDER_STOP_ON_STDIN_EOF=1`, its server shuts down when the app's pipe to
its stdin closes, which happens when the app crashes too. The app finds `bun` on `PATH`, or at
`BUILDER_BUN` if you set it. Opened from Finder, it doesn't see your shell's `PATH`, so start it from
a terminal for now. App windows load only the server's origin; other links open in your browser.

Known limitation: suppose you started a server from a terminal with `BUILDER_SINGLE_USER=1`, and an
app window with no stored session attaches to it. That window has no way to sign in. Open the
server's ready URL once, or quit that server and let the app start one.

## Next step: packaging

`bun build --compile` can't ship the server: it starts `.ts` files at run time, and plugins read
their own folders. A packaged app instead ships a `bun` binary and the source tree (`apps/server`,
`apps/web/dist`, `packages`, `plugins` and their `node_modules`) as electron-builder
`extraResources`, and starts the server from `process.resourcesPath`.
