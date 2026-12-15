---
name: desktop-app
description: Building a desktop app in a workspace with no display; the person opens its window on their own computer.
---

# A desktop app

Electron's binary exits here for want of a display, even headless, and Tauri's build needs system libraries this workspace lacks. So install, typecheck, tests and the production build run here, and README.md tells the person how to start it. With no stack named, use Electron, which builds with Bun alone.

## Build (Electron)

- `package.json` has `"main": "dist/main.js"` and no `"type"` field, since the build writes CommonJS:

```json
"build": "bun build src/main.ts src/preload.ts --outdir dist --target node --format cjs --external electron && bun build src/renderer/index.html --outdir dist/renderer",
"start": "electron ."
```

## How to check it

Run the typecheck, tests and build. Serve the page with `bun --port 5173 ./src/renderer/index.html` and look at it with builder look; calls to the main process fail there, as a browser has no preload API.
