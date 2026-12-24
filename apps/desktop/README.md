# Builder desktop

An Electron shell for macOS. It runs Builder's server as a child process and shows the web interface
in its windows.

```sh
bun run desktop
```

If `apps/web/dist` is missing, this builds the web interface first; after you change the interface,
rebuild it yourself. Then it bundles `src/main.ts` to `dist/main.js` and starts Electron (which
downloads its binary on first run). It starts Electron from a copy of its app bundle named Corbits Builder (`dist/Corbits Builder.app`,
an APFS clone made again when Electron, the icon or the launcher changes), because macOS takes the
name in the Dock and the app menu, and the icon in Spotlight and Finder, from the bundle.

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

## App icon

The Dock shows one of three icons, Blueprint unless you pick another under Settings → Preferences →
App icon, in its light or dark drawing as the system's appearance changes. (On Windows and Linux the
windows show it.) The page asks for it through the preload's `builderDesktop` bridge; the main
process checks the name and keeps it in `app-icon.json` in the app's user data folder. Spotlight and
Finder always show Blueprint. `assets/icons` holds a 512px PNG per icon and appearance, and each
icon's Icon Composer source (`*.icon`) for packaging.

## Folder picker

The page learns where a folder is through the same bridge, in two ways. `folder.pick` asks the main
process to show the system's folder dialog, for the folder control under the prompt box and the
**Projects folder** setting, and returns the path the person chose. `folder.pathOf` returns the path
of a folder the person dropped on the page; the preload reads it from the dropped file, so the page
can't name a path itself.

## Tray and notifications

The app follows the notification feed of the workspace the page has open, with the window's session.
It tells each target in turn (`src/notifications/`): the tray's item (`src/background/`, with what else Builder needs to keep running with no window) and the
system's notifications. A target is a function that is given the feed, so another one is a new file
and one more entry in that list.
It lists every project in the feed in the tray (the menu bar on macOS); Settings → Preferences →
Notifications decides which ones its count includes and which system notifications show. The tray's
menu also shows the New project page, opens Settings and quits.
macOS asks for permission when the first workspace opens. Electron does not say what the person answered, so
`src/notifications/permission.m` reads it from macOS, and Settings turns the switches off while macOS does not allow them.
`bun run build` compiles that file on a Mac, with Apple's command line tools (`xcode-select --install`).
On macOS a click with either button
opens a panel in place of the menu; it opens Builder too, since Builder can run there with every window closed.
On macOS the first Cmd+Q with a window open asks whether Builder stays in the menu bar or quits, and keeps the answer;
Settings → Preferences changes it. Quit Builder in the tray always ends it.

On Windows a double-click on the tray's icon brings Builder's window to the front, and a right click opens the menu.

## Next step: packaging

`bun build --compile` can't ship the server: it starts `.ts` files at run time, and plugins read
their own folders. A packaged app instead ships a `bun` binary and the source tree (`apps/server`,
`apps/web/dist`, `packages`, `plugins` and their `node_modules`) as electron-builder
`extraResources`, and starts the server from `process.resourcesPath`.
