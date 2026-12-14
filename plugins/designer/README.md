# @corbits-builder/designer

Owns interface design as static mockups (`index.html`, `tokens.css`, `styles.css`, `DESIGN.md`) and design decision screens.

## Public surface

`plugin.ts` registers the plugin and `guided-design` plan:

- Agent action: `mockup`, backed by `src/prompt.ts`, `src/start.ts`, `src/inputs.ts`, `starter/`, and `themes/`.
- Screens: `design-application`, `decide-layout`, `review`, and `choose`.
- Task: `tweak` updates colors, fonts, corners, and spacing in `tokens.css`.

## Connection

Depends on `@corbits-builder/plugin`, `@corbits-builder/plugin-ui`, and `@corbits-builder/schemas`. The coordinator starts passes with `builder execute`. Keep `starter/DESIGN.md` and `tokens.css` aligned with `plugins/coder`.
