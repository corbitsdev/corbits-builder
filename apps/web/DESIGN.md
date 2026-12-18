# Workspace design contract

The workspace uses the existing Corbits UI components and the `src/styles.css` semantic aliases, with a single theme.

- **Palette and surfaces:** the `--surface-*` steps in `src/styles.css`, drawn from one OKLCH neutral scale, layer the window from its ground up to what floats over it; `--wb-muted` for selected controls, `--wb-foreground` for primary text, `--wb-muted-foreground` for supporting text, and `--wb-ring` for keyboard focus. Depth comes from those steps and the shared lifts (`--wb-raised-shadow`, `--wb-risen-shadow`, `--wb-pane-shadow`), not from hairlines between regions. Inherit light/dark palettes from the shell. No colours or shadows of your own.
- **Typography:** inherit `--wb-font-ui`; use `--wb-font-mono` only for version metadata. Text takes one of three sizes from `src/styles.css`: `--font-size-ui` (controls, labels, metadata; the body default), `--font-size-content` (messages, documents, what a person types) and `--font-size-code` (monospaced text); section headings 1rem, document titles 1.125rem.
- **Spacing:** existing `--space-*` 4px grid; 16–24px reading insets, 8–12px control gaps, existing radius tokens. Controls take the library's sizes, or the app's small button (`--control-height-sm`, 28px) for secondary actions in toolbars, rows and dialogs; none is smaller than 24px.
- **Layout:** desktop always presents conversation left and outputs right, including before the first artifact. Each region scrolls independently. Document review is never modal, and the composer stays usable. Below 760px use explicit pane buttons; preserve both mounted panes and draft state.
- **Artifacts:** documents open as vendored `PanelTabs` / `PanelTab` (one tab, one title; no second heading and no select). The pane follows the document under approval, or the newest one filed, until the reader picks a tab or version; that choice holds until a newer version is filed (`tab-follow.ts`). Render retained real content through the shared Markdown/JSON/sandboxed HTML renderers. HTML stays in a desktop or phone device frame around that sandbox; the frame is a size cue, not a running app. A version menu lists retained versions and reads another only on request. Comparison marks changes inline like tracked changes (`src/revisions.ts`), and only when an earlier body is retained. Clicking a passage adds it to the prompt. Pending and error states show the real state of the read. Approval wording comes from `wording.approval` in `src/config.ts`.
- **States and motion:** preserve global visible focus; native select interaction is keyboard-accessible. Use the existing Corbits ThinkingIndicator only for an in-session generation (a send still in flight, or a reply this session is still waiting on). Opening an existing project does not raise the bottom busy strip and does not show a thinking mark; the chat-left/artifact-right split mounts immediately and persisted messages render in place. Pane selection is instant, without decorative entrance animation or a blocking setup card. Conversation and read errors, and empty panes after a finished read, are short status lines in the pane that already owns them — never a bordered setup card or a second full-screen wait.
- **Voice:** plain, concise descriptions of actual state. Empty output space explains where documents will appear; previews and workflow progress appear only when the server reports them.

## Principles

Each line is the short form. Before visual work, read its section in
[DESIGN-PRINCIPLES.md](./DESIGN-PRINCIPLES.md).

1. [Depth from layered surfaces, not lines](./DESIGN-PRINCIPLES.md#1-depth-from-layered-surfaces-not-lines): `--surface-*` steps, darken the ground for contrast, no hairlines between regions.
2. [Calm, not harsh](./DESIGN-PRINCIPLES.md#2-calm-not-harsh): soft wide shadows only over scrolled content; small resting contrast, modest hover.
3. [Colour is reserved](./DESIGN-PRINCIPLES.md#3-colour-is-reserved-neutral-is-the-default): primary marks the one main action; focus rings only for the keyboard.
4. [Light type, three sizes](./DESIGN-PRINCIPLES.md#4-light-type-three-sizes): UI 14, content 15, code 12; hierarchy from size and colour before weight.
5. [Uniform spacing](./DESIGN-PRINCIPLES.md#5-uniform-spacing-tight-with-room-for-text): tight and matching on every side, room only where text needs it, no doubled clearance, a gap between neighbours.
6. [Short motion, no layout shift](./DESIGN-PRINCIPLES.md#6-motion-short-quick-and-without-layout-shifts): effects start on the action; keep space for what comes and goes; disable rather than hide.
7. [Scroll edges fade](./DESIGN-PRINCIPLES.md#7-scroll-edges-fade-and-the-fade-is-shared): the shared dock fade, nearly solid, with the scroll bar above it.
8. [One home for each thing](./DESIGN-PRINCIPLES.md#8-remove-what-is-redundant-give-each-thing-one-home): remove duplicates and decoration; icons where clear; facts as tags and pills.
9. [Native on the desktop](./DESIGN-PRINCIPLES.md#9-it-feels-native-on-the-desktop): unselectable chrome, centred traffic lights, native dropdowns.
10. [Fix the pattern, not the instance](./DESIGN-PRINCIPLES.md#10-fix-the-pattern-not-the-instance): correct the shared component, token or class, and bring its siblings in line.
11. [Plain copy, literal reading](./DESIGN-PRINCIPLES.md#11-copy-is-plain-and-instructions-are-taken-literally): say what the person does; apply a stated rule as a rule; ask when the target is ambiguous.
