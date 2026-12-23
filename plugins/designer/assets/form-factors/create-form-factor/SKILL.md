# Write a form factor

## Outcome

A form factor saved with the project for a screen Builder has none for, such as a menu bar panel, a TV or one specific phone. The designer follows its rules and makes its screens at its sizes. Write it yourself, before the designer starts.

## Format

One JSON object:

- `is`: its own name.
- `label`: the name a person reads, at most 60 characters.
- `rules`: Markdown, at most 4,000 characters. They never allow the menu bar, the desktop, a window's title bar or its buttons to be drawn, not even as context.
- `sizes`: one to six of `{ "name", "width", "height" }`, the default first, each side 64 to 4096 CSS pixels.
- `platforms`, optional: extra rules by platform, `{ "<platform>": "<Markdown>" }`, each at most 2,000 characters.
- `basedOn`, optional: one of Builder's form factors.
- `frame`, for one written whole and not for one based on another: what the preview draws around the screen, so the person sees the design where it lives. The name of one of Builder's frames, or one you write.

Names, of sizes and platforms too, are lowercase words joined by hyphens.

## Written whole

```json
{
  "is": "menu-bar-panel",
  "label": "Menu bar panel",
  "rules": "# Menu bar panel\n\nA panel that drops from the app's icon in the menu bar. Traits: pointer fine, hover hover.\n\n## Layout\n\n- One column. A sidebar, tabs across the top or a table never fits.\n\n## The system draws\n\n- The menu bar, the icon, and the panel's arrow and shadow. Leave them out.",
  "sizes": [{ "name": "panel", "width": 360, "height": 480 }],
  "frame": "mac-menu-bar"
}
```

## Based on one of Builder's

Only for the same kind of screen as the built-in, such as a folding phone on `phone-app`. A desktop window, a panel or a widget is not a web app: write it whole.

Name the built-in in `basedOn` and give only what differs. The rest comes from the built-in: label, rules, platforms, sizes and starting files. Your `rules` are added after the built-in's and win where they differ, a platform you give replaces the built-in's of that name, and your `sizes` replace all of its sizes. The preview draws the built-in's device around it, for one based on `web-app` at sizes named `desktop` or `phone`. Any other stands in a plain box.

```json
{
  "is": "iphone-17-pro",
  "platform": "ios",
  "basedOn": "phone-app",
  "label": "iPhone 17 Pro",
  "sizes": [{ "name": "iphone-17-pro", "width": 402, "height": 874 }]
}
```

## A frame

Only the first size gets a frame. Other sizes stand in a plain box. Name one of Builder's in `frame`:

- `mac-menu-bar`: a panel under its own icon in the Mac menu bar.
- `mac-window`: a Mac app window with its title bar and buttons.

Leave what a frame draws, such as the menu bar icon or the title bar, out of `screens` and out of the instruction: the designer makes only what is inside the frame.

When none of Builder's fits, write the frame yourself. For a 338x158 widget on a home screen:

```json
{
  "frame": {
    "html": "<style>html,body{height:100%;margin:0}body{background:#dcdce2}</style><div style=\"position:absolute;inset:6px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.2)\"></div>",
    "width": 350,
    "height": 170,
    "left": 6,
    "top": 6,
    "radius": 12
  }
}
```

- `html`: one static page, at most 12,000 characters, laid out at exactly `width` by `height` CSS pixels, with no margin on its body. It runs no script and loads no font, image or stylesheet; draw icons as inline SVG.
- `left`, `top`: where the screen's corner is in it. The preview puts the screen there at its first size, over the page, so leave that area empty. A shadow the system gives the screen goes on an empty box of the screen's size in that place.
- `radius`, optional: the screen's corner radius in pixels, when the system rounds its corners, as it does a panel's.

A good one is close to the real thing in shape, measures and system font, and quiet in color so the design stands out. Keep it tight, at most one and a half times the screen's width: the wider the frame, the smaller the screen is drawn. Leave out wallpaper pictures, other apps and anything that tells a story.

## What makes a good one

- It is named for the kind of screen, not the product: `menu-bar-panel`. A window and its menu bar panel are two form factors.
- Its rules are at most 20 short lines a designer can follow and check:
  - what the screen is and how it is used, with its traits: pointer coarse or fine, hover or none, nav-controls none or back;
  - the layout that fits, and what never fits;
  - what the system draws around the design, so the design leaves it out;
  - what the system decides of the look, with values to copy.
- Its sizes are the design's own area, without the device or desktop around it. Use the size the person gave, or else the one the platform documents. Do not make one up.
- It has platform rules only for what differs between platforms.
- It leaves out the product's features and its look.

## Save it

Start designer mockup again with the object in `formFactors`: `[{ "is": "menu-bar-panel", "label": "Menu bar panel", "rules": "A panel that drops from its icon in the menu bar. Never draw the menu bar, the desktop, a title bar or window buttons.", "sizes": [{ "name": "panel", "width": 360, "height": 480 }], "frame": "mac-menu-bar" }]`. It is added to the others the project is for. Builder checks it, and a refusal says what to fix. When it has `platforms`, add `platform` to name one alone; when it has none, leave `platform` out. Once it is saved, its name is enough: `iphone-17-pro-ios`.

## Common sizes

Desktop window 1280x800. Menu bar or tray panel 360x480. Tablet 1180x820. TV 1920x1080, with 80 at the sides and 60 at the top and bottom kept clear. Kiosk 1080x1920. Home screen widget 338x158. Browser extension popup 400x600. Round watch 192x192.
