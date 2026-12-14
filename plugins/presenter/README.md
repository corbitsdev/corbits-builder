# @corbits-builder/presenter

Owns audience slide decks built from approved project documents and the chosen design.

## Public surface

`plugin.ts` registers the `present` action and presenter agent (`prompt.md`, `src/start.ts`, `src/inputs.ts`, `skills/`).

The agent writes `out/deck.json` and runs `bun .inputs/deck.js` (bundled from `src/deck.ts`) to produce:

- `out/index.html`: self-contained HTML deck styled with `.inputs/design/tokens.css`.
- `out/deck.pptx`: native PowerPoint deck generated with `pptxgenjs`.
- `out/deck.pdf`: PDF printed from `out/index.html` with Chromium.

## Connection

Depends on `@corbits-builder/plugin`, `@corbits-builder/schemas`, and `pptxgenjs`. The coordinator runs `builder execute presenter present` and saves `out/` with `builder files save`.
