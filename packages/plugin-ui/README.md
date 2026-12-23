# @corbits-builder/plugin-ui

Owns shared React UI primitives for plugin screen views.

## Public surface

Each module is its own subpath export:

- Screen framing: `screen` (`ScreenViewProps`), `screen-card`, `screen-actions`, `page` (see below), `page-frame`.
- A design's form factors: `form-factors`, their names and pictures, and `device`, the device drawn around one.
- The prompt box: `composer-bridge`.
- Choices and review: `choice-row`, `choice-segments`, `comparison`, `comment`, `comment-layer`, `comments`.
- Content and forms: `markdown`, `credential-form`, `server-key-form`, `sign-in-form`.
- Menus: `menu-panel` (`MenuPanel`), the panel every menu opens in.

## Connection

Built on `@corbits/react-ui`, `@corbits-builder/plugin`, and `@corbits-builder/schemas`. Plugins import these primitives so every screen matches `apps/web` styling and tokens.

## The page

A pane surface (`stage`, `canvas`, `corner`, `rail`) fills a page the host lays out under the
room's close button and over its floating prompt box. The `page` module is the whole contract; a
surface never reads the room's own measures (`--box-height`, `--dock-*`, `--room-*`), and the
`corbits-builder/no-room-variables` lint rule holds plugins and this kit to that.

- Flow, the default: the host's one scroller holds the surface. Its content starts below the top
  row, runs on behind the prompt box under the shared fade, and its last row scrolls clear of the
  box and of anything in `PageFoot`. A plain surface writes nothing for this, and nests no
  page-level scroller of its own.
- `PageBounded`: a page that ends at hard edges, from below the top row to the top of the box, with
  no fade; what it holds scrolls itself, as a framed web page does. A surface switches between flow
  and bounded by rendering it or not, so the choice can follow its own state.
- `PageTop` (`start`, `middle`): the top row, level with the room's close button. `PageBack` goes in
  `start`; a step's eyebrow or the name of what is open goes in `middle`.
- `PageFoot`: floats above the prompt box, centred.
- `PageAside`: floats at the page's end edge, centred between the top row and the box; on a narrow
  page it joins the foot, as a row.
- `usePageScroll(position)`: keeps a view's scroll position across the surface's own views.
- `usePageGround("frame")`: stands the page, and its fade, on the frame's gray.

The layers render through `PageLayersProvider`, which the host supplies. Outside a page the host
lays out, such as a dialog or a story, they draw in place.
