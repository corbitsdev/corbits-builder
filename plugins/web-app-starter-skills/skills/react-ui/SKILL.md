# @corbits/react-ui (0.5.1)

The client starter pins `@corbits/react-ui` 0.5.1. Build every part from a kit
component and write your own only for what the kit lacks.

`reference/props.d.ts` is the single source of truth for props: the exact
props, defaults and import path of each component a web app is built from.
Read it before you write JSX. The kit exports more than the sheet lists, such
as charts, menus, tooltips and chat parts. When the app needs one of those,
read only that component's type file,
`client/node_modules/@corbits/react-ui/dist/ui/<name>.d.ts`, and nothing else
in `client/node_modules/@corbits/react-ui`.

## Rules

- Import from the package root: `import { Button } from "@corbits/react-ui"`.
- These modules are not in the package root. Import each by its subpath,
  `@corbits/react-ui/ui/<name>`, and check `client/package.json` for the
  package it needs. The starter has `sonner` and none of the Radix packages:
  install the one a module needs first.
  - `ui/toast` (`Toaster`, `toast`): `sonner`.
  - `ui/dialog`, `ui/command-palette`, `ui/sidebar-search` and
    `ui/mic-permission-dialog`: `@radix-ui/react-dialog`.
  - `ui/menu`: `@radix-ui/react-dropdown-menu`.
  - `ui/tooltip`: `@radix-ui/react-tooltip`.
- The starter already imports `theme.css` in `client/src/styles.css` and
  mounts `ThemeProvider` and `Toaster` in `main.tsx`.
- Use theme tokens for colour: `bg-background`, `text-foreground`,
  `text-muted-foreground`, `border-border`, `bg-card`, `bg-primary`.
- Links go through the router: `<Button asChild>` takes a React Router
  `Link` as its child.

## Gotchas

- `Card` has no `CardContent`. Put the body directly inside `<Card>`.
- `TopBarTitle` renders an `<h1>`. With it on the page, use
  `Section as="h2"` so the page has one `<h1>`.
- `PageShell` `className` styles the outer scroll wrapper, not the inner
  centered column. Put padding and layout classes on a child.
- `theme.css` sets dark tokens under
  `@media (prefers-color-scheme: dark) { :root:not(.dark):not(.light) }`,
  which beats `:root`. Override light tokens on `:root, .light`, and dark
  tokens on both `.dark` and that media rule.
