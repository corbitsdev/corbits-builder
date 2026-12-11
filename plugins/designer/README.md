# Designer

The product designer. It designs an interface, such as a web app, a mobile
app's screens, a dashboard or a marketing page, as a clickable HTML and CSS
mockup with a `DESIGN.md` for whoever builds it. It files each mockup as one
design option for the person to try and choose. It works from its instruction,
from the project's documents when there are any, or from a description of
something that exists. Its screens let the person choose the look on one sample
page of the style, decide the layout, review a mockup, choose between designs
and pick fonts and colors.

## Where it fits

This folder is the whole designer plugin. The `builder` block in its
`package.json` names its actions (the `mockup` workflow and the
`design-application`, `decide-layout`, `review`, `choose`,
`pick-fonts` and `pick-colours` screens) and its design workspace (`design`:
the starter, the themes and the looks a concept can name). It also names the project values for its fonts and
colors, the agent the hub builds and installs from its prompt, workspace and
role (`agents`), and the starter that starts its runs (`starters`). The
[coordinator][coordinator] starts it with `execute`, one designer per design
concept and pass. Its tools are `read_file`, `write_file`, `edit_file` and
`grep` in its workspace, `check_design` and `report_blocked`; it has no
shell. The hub reads this plugin's starter and themes through its manifest.

## Layout

- `src/mockup/definition.ts`: the `mockup` action's input and how the
  coordinator fills it: its summary, when to use it and when not, and each
  field. The manifest keeps only what the folder cannot say, such as what the
  action reads and returns and which workflow it starts.
- `src/start.ts`: the starter. It refuses a call that has no theme for a
  concept (the design the person chose, one of the themes, the person's brand
  saved, or `createTheme`) or no guidance (filed requirements, an app, or
  `audience` and `screens`). It also refuses a concept whose designer is still
  at work, and a saved `design.tokens` and `design.theme` that are not a set of
  design tokens with the one in use. Once the person has chosen a design, the
  concept is named for that design and its look comes from the design, not from
  the theme the call named. Each call names one concept; the starter starts one
  designer for it and writes the run's assignment from the filed documents, the
  concept and the instruction.
- `src/default-looks.ts`: the looks, both as the coordinator reads them in the
  mockup's guidance and as the designer's Looks skill gives them, from
  `design.looks`.
- `skills/create-theme/SKILL.md`: the Create a theme skill. `src/prompt.ts`
  appends both skills, Looks and Create a theme, to the designer's system
  prompt.
- `src/contract.ts`: the documents a designer can read, its assignment text,
  and `fullTheme`. `fullTheme` is the one place that decides whether a concept
  names a full theme; when it does, the theme's whole `DESIGN.md` goes into the
  assignment. Once the person chose a design, none does, since that design's
  set of tokens gives the look.
- `src/prompt.ts`: the system prompt, as its default export, which the manifest
  names as the agent's prompt. The hub builds the agent from it and the role:
  a designer works in a design workspace on a posix sidecar, and its reply
  waits until the design is checked and filed. A later pass on the concept is
  a new run that starts from the draft this one left.
- `src/design-application/`, `src/decide-layout/`, `src/review/`,
  `src/choose/`, `src/pick-fonts/`, `src/pick-colours/`: the screens. Each has
  a `definition.ts`, which validates the input and prepares what the screen's
  `view.tsx` draws; an action with a view is a screen. `src/pick-fonts/data.json`
  is the font list it offers. `design-application` shows the quick designs on
  one sample page and saves the design the person chooses as `design.theme` and
  `design.tokens`; `decide-layout` asks about navigation and lists from the
  requirements' outline and saves `layout.navigation` and `layout.records`.
- `src/aesthetic/`: the sliders, scorecard and trait cards that
  `design-application` shows on its guided path, with the schemas for
  `design.sliders` and `design.overrides`.
- `starter/`: the workspace every design begins from: `.builder/DESIGN.md`,
  `.builder/designs/index.html`, `.builder/designs/screens/home.html` and
  `.builder/designs/styles.css`, plus a `README.md` for the designer that is
  not filed with the design.
- `themes/`: the design themes a concept can name. Each is a
  `DESIGN.md` of the theme's foundations (palette, type, spacing, layout on
  wide and narrow screens, how records, forms, navigation, buttons, empty
  states and status are drawn, and do and do not rules) and a `designs/`
  bundle: its stylesheet, which seeds the workspace, and a sample app to
  preview it.
- `src/skills.ts`: Bun macros that inline the starter, themes and skills
  where the plugin's own code reads them.

## Working on it

The coder relies on the starter's `DESIGN.md` and token names as the design
contract, so change them together with the [coder][coder].
`bun run typecheck` and `bun run test` cover it, and `bun run dev` runs it in
a real project.

[coordinator]: https://github.com/corbitsdev/corbits-builder/tree/main/workflows/coordinator
[coder]: https://github.com/corbitsdev/corbits-builder/tree/main/plugins/coder
