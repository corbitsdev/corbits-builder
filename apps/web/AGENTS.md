# Builder Interface

Builder is one coherent product. Every new page, setting, document view, or agent interaction extends what already exists rather than adding a second pattern. See [DESIGN.md](./DESIGN.md) for the workspace design contract and its principles; before visual work, read the section of [DESIGN-PRINCIPLES.md](./DESIGN-PRINCIPLES.md) that covers it.

## Core Intent

- **One visual language:** Build with `@corbits/react-ui` and the existing CSS tokens in `src/styles.css`. Keep styles in sibling `*.module.css` files (zero Tailwind) and user-facing copy in `src/config.ts`.
- **Clean MVC split:** Every stateful page or region splits into `*.model.ts` (server reads, state, view props), `*.view.tsx` (stateless presentation, Storybook-ready), and `*.tsx` (wiring). Views never call APIs or mutate server state directly.
- **First-class artifacts:** Every artifact kind appears as a row in the sidebar Files list, opens flush in the shared pane with the single floating bar, supports margin comments, and reuses the shared version/loading/empty/error states.
- **Boundaries are enforced by tooling:** `.oxlintrc.json` and `.dependency-cruiser.cjs` enforce view/model isolation, workspace area layers, and zero circular imports. Keep this file focused on product intent.
