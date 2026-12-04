# @corbits-builder/plugin-ui

The pieces a plugin's screen view is drawn with. They are built on the
interface's own components and tokens, so every screen looks alike. Each one
is its own entry point.

- `screen`: `ScreenViewProps`, the view boundary: prepared data, the draft and
  functional draft setter, submission, outcome feedback and placement, and the
  resources the host lists a screen (`ShownDocument`, `ReviewedDesign`,
  `ChoosableConcept`). A decision's accept is declared in the screen's
  definition, so the host draws it without the view. Only writer approval
  receives `openDocument(kind)`. Room reply staging and page closure stay in the
  host.
- `screen-card`: `ScreenCard`, a question's framed card, and `ScreenSettled`,
  the one quiet line it leaves once answered.
- `screen-actions`: `ScreenActions`, a question's row of actions with the
  host's Cancel, unless one of the view's own buttons already says no.
- `document-block`: `DocumentBlock`, a filed document as the person sees it
  everywhere: its title, which opens it, its version, and its own summary, or
  a way to read it when it has none. Use it wherever a view shows a document,
  so a document up for approval and one handed back finished look the same.
- `comparison`: `Comparison`, things the person weighs side by side and picks
  one of.
- `markdown`: `Markdown`, a passage of model-written markdown rendered safely,
  and `DocumentView`, a whole document read for itself.
