---
name: create-form-factor
only-when-saved: design.form-factor
description: Writes a new form factor, the rules and sizes for a kind of screen the designer has none for, such as a menu bar panel, desktop window, TV or kiosk; use when none of the designer's form factors fits the product.
---

# Create a form factor

## Outcome

A form factor saved with the project, which every later design for it follows. Write it yourself, before you start the designer; do not make the design yourself or give it to another agent.

## Steps

1. Name it for the kind of screen, not the product: lowercase words joined by hyphens, such as `menu-bar-panel`. One surface each: a window, its menu bar panel and its notification are three form factors, and each gets its own design.
2. In your workspace, write the folder `form-factors/<name>/`:
   - `FORM-FACTOR.md`: its rules, in the outline below.
   - `sizes.json`: its sizes, from the table below.
   - `platforms/<platform>.md`, when it differs by platform: three to six lines on what only that platform does, such as `platforms/macos.md` and `platforms/windows.md`.
   - `based-on`, when most of a built-in one's rules hold here too: its name alone, `phone-app`, `watch-app` or `web-app`.
3. Run the script with every form factor the project is for, new and built-in, with the platform when the person named one. It checks the files, says what to fix, and writes `form-factors/values.json`:

   ```
   bun .skills/create-form-factor/pack.ts '[{ "is": "menu-bar-panel", "platform": "macos" }]'
   ```

4. Save them: `builder files save --values form-factors/values.json`. Then start the designer.

To change one later, edit its files and run steps 3 and 4 again. Saving replaces all of the project's own form factors, so keep each one's folder in `form-factors/`.

## Sizes

Look the size up here; do not make one up. A size the person gave wins over the table. For a surface that is not here, use the size its platform documents.

| Surface                 | Size in CSS px, the default first                     | Why                                                | What the system draws or decides                                                                                   |
| ----------------------- | ----------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| desktop window          | 1280 by 800                                           | fits a 13-inch laptop beside its menu bar and dock | title bar and window buttons, menu bar, shadow                                                                     |
| menu bar or tray panel  | 360 by 480                                            | one column of controls under its icon              | menu bar and icon, panel material, light or dark, system font                                                      |
| notification banner     | 360 by 80                                             | about as wide as on macOS and Windows              | the whole card; the app gives an icon, a title, two lines and button names                                         |
| tablet                  | landscape 1180 by 820, portrait 820 by 1180           | an 11-inch iPad                                    | status bar (24 at the top), gesture bar (20 at the bottom)                                                         |
| TV                      | 1920 by 1080                                          | what TV apps are laid out at                       | nothing, but edges may be cropped: keep 80 at the sides and 60 at the top and bottom clear, focused cards included |
| car center display      | 1280 by 720                                           | a common CarPlay size                              | the car's own bar, light or dark by time of day                                                                    |
| kiosk                   | 1080 by 1920                                          | an upright full HD touch screen                    | nothing                                                                                                            |
| wall display            | 1920 by 1080                                          | a full HD screen nobody touches                    | nothing                                                                                                            |
| home screen widget      | medium 338 by 158, small 158 by 158, large 338 by 354 | an iPhone 390 wide                                 | rounded corners, light, dark or tinted                                                                             |
| lock screen widget      | rectangular 160 by 72, circular 72 by 72              | an iPhone 390 wide                                 | everything in one color over the wallpaper, no background                                                          |
| round watch             | 192 by 192                                            | the smallest round Android watch                   | the time at the top; only the circle shows                                                                         |
| browser extension popup | 400 by 600                                            | browsers allow up to 800 by 600                    | browser toolbar and frame                                                                                          |
| smart display           | 1024 by 600                                           | a 7-inch kitchen display                           | nothing                                                                                                            |

sizes.json lists them, the default first, which the person's review pictures use. Give the design's own area, without the device or desktop around it:

```json
[{ "name": "panel", "width": 360, "height": 480 }]
```

## FORM-FACTOR.md

About 20 short lines under these headings, in this order, each a rule a designer can follow and check:

```markdown
# Menu bar panel

## What it is

- A panel that drops from the app's icon in the menu bar or tray. A click on the icon opens it; a click outside or Escape closes it.

## How it is used

- Pointer and keyboard, a few seconds at a time. Controls are at least 28px high and text at least 11px.

## Size

- panel, 360 by 480. From the table: menu bar or tray panel.
- One column. A sidebar, tabs across the top or a table never fits. A long list scrolls inside the panel.

## The system draws

- The menu bar, the icon and the panel's arrow and shadow. Leave them out: the design is the panel's inside, edge to edge.

## The look

- The system decides, over the project's tokens: a plain panel, #F6F6F6 in light and #2B2B2D in dark, system text at 13px, 6px corners on controls. Add these to tokens.css as --system-surface, --system-text and --system-font.
- The project's look sets: one accent color, on the main action, and the content.

## Do and do not

- Do put the one figure or action people open it for first, and Settings and Quit last.
- Do not draw a page header, a logo, a hero, cards inside cards or a footer.
```

- Under `## Size`, give each size of sizes.json a line that ends with where it is from: `From the table: <surface>.`, `From the person: <their words>.` or `From the platform: <what documents it>.`
- Under `## The look`, keep both lines. Where the system draws the surface, its material, light or dark and type win over the project's look, with values the designer can copy. Where it decides nothing, as on a kiosk, write `nothing`, and do not rule out light or dark: that is the look's choice.
- Take the rest from the platform's own guidelines and from what the person said. Leave out the product's features.

With `based-on`, the built-in's rules, platforms, sizes and starting files come with it. Write only what differs, always under What it is, The system draws and The look; your rules win. Leave out `sizes.json` and `## Size` only when the size is the same.
