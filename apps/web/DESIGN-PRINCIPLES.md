# Design principles, in detail

The why and the how behind the principles listed in [DESIGN.md](./DESIGN.md#principles). Read the
section for what you are changing before visual work. Each rule came from a correction made more
than once, so the examples are cases that went wrong.

## 1. Depth from layered surfaces, not lines

Depth comes from surfaces stacked one step apart, each a calm colour from one OKLCH neutral scale
(0 to 900) through the `--surface-*` tokens in `src/styles.css`. Don't set a colour of your own.

- The shell sits one step off white, in the web app and the desktop app alike. The page a person
  reads or chats on is white. The project sidebar is its own surface: not white, and not the
  ground under it. Dialogs, the prompt box's container and choice lists stand on a gentle surface,
  never plain white; a field or the prompt line on them can be white.
- When two layers need more contrast, darken the ground under them rather than lightening what
  sits on it, and re-tune the hover colours that stand on that ground.
- Separate regions by surface, not by a hairline. The shell header, a dialog's foot and a sidebar
  heading need no line. A line stays only where it sets a header off from the body it heads.

## 2. Calm, not harsh

- Shadows are soft and spread wide. A foot shows a shadow only while content scrolls under it.
  Choosing an option inside a container leaves the container's shadow alone.
- At rest a control differs little from its ground, and hover lifts it more, but not by much. Take
  hover colours from the existing surface tokens.
- Hovering an active or selected item shows a brighter shade of its own colour, never white.

## 3. Colour is reserved; neutral is the default

- The primary colour marks the one main action of a view, and nothing else. A secondary or utility
  action (downloading a bundle, closing an attachment) uses the outline or ghost style. A Settings
  screen needs no primary colour at all.
- States that ask for attention without urgency, such as "waiting on you", take a secondary colour.
  Don't tint something warm when neutral serves.
- Focus rings show only for keyboard focus, never on a click.

## 4. Light type, three sizes

- Text takes `--font-size-ui` (14px), `--font-size-content` (15px) or `--font-size-code` (12px).
  Icons are sized to the text beside them.
- Weight is the last tool, not the first. Prefer regular and medium. A headline, a dialog title or
  a status beside a title should not match the title's weight. A screen with several bold lines is
  wrong.
- Build hierarchy from size, colour and space: a page header set apart from the group headings
  under it, a small grey eyebrow above a title, a plan heading a little smaller than its contents.

## 5. Uniform spacing: tight, with room for text

- Use the `--space-*` grid, and make each region's padding match on every side unless there is a
  reason: the top equals the right, the bottom matches the top. Compare a new dialog, card or step
  with its neighbours and match them.
- Default tight: dialogs, callouts, steps, chat insets and narrow layouts are compact. Give room
  only where text needs it: a lead under a title, the top of a settings page, the gap between a
  title and the menu below it, line height in a summary.
- Don't add clearance a container already gives. If the room or a toolbar holds content clear of
  its controls, the content inside adds no top padding of its own.
- Leave a small gap between adjacent rows or buttons, so a hovered one never merges into a selected
  neighbour.
- Align things: buttons level with the title they act on, a row's control at its end, a side
  column at the same height as the close button across from it.

## 6. Motion: short, quick, and without layout shifts

- Transitions are short but present: a quick ease, never an instant switch. Opening something is
  quick.
- An effect starts when the person acts, not after the animation ends. Nothing that belongs to the
  open state (a fade, a dim) appears only once the motion has finished. Switching between Home and
  a project, or between panes, has no entrance animation. The one exception: starting a new
  project slides its sidebar in, once, so the person discovers where the project now lives.
- Nothing moves the layout. Keep space for a control that comes and goes (Home leaves the sidebar
  toggle's slot empty). Opening the prompt box doesn't push content sideways. An action that can't
  run shows disabled, with a plain reason, rather than disappearing.
- Tooltips wait 2.5 to 3 seconds, give way to an open dropdown, and don't come back when the
  dropdown closes unless the pointer triggers them again. Information on a page shows at once.

## 7. Scroll edges fade, and the fade is shared

- Content scrolls behind the prompt box, with room to reach its end, and fades out just above the
  box: a short ramp to nearly solid, never fully opaque, with no hard line and no blur. The
  host draws it: plugin surfaces get it from the host's page (flow by default), and host
  scrollers use `pages/workspace/dock-fade.ts`; don't copy the gradient.
- The scroll bar stays visible and runs above the fade. Where a page's scroll bar can't, the page
  goes without the fade.

## 8. Remove what is redundant; give each thing one home

- One way to do each thing. When the header gives Settings and Home a permanent place, other routes
  to them go. A dialog with a close mark needs no Close button too. Project actions live in the
  ⋯ menu on the active tab.
- Remove what doesn't help: a decorative icon, an expand button on a short list, a line stating
  something obvious ("Saved in this browser"), a file name under an image, an ellipsis added where
  text already fades out.
- Prefer an icon where it reads clearly (an X for close, a panel icon for hide). Use real icons from
  `lucide-react`, never typed symbols.
- Give existing elements more to do before adding new ones: the version label copies the full
  environment.
- Show facts as metadata, not prose: a version as a tag, a comment count as a pill, a file's type as
  its icon.

## 9. It feels native on the desktop

- In the desktop app, interface text can't be selected; on the web it can. Content always can.
- The traffic lights and the header's tabs share one vertical centre, and the window's inner
  corners follow the OS window's radius.
- Dropdowns look native: they open close to their trigger, without an arrow. The trigger stays
  highlighted while its menu is open.

## 10. Fix the pattern, not the instance

- When a correction applies to one button, dialog or row, find every sibling and fix the shared
  component, token or class. Don't hardcode one case. If two variants differ, keep the better one
  and move the rest to it.
- Siblings match: every dialog has the same header, insets and surface. Button sizes follow
  importance (a secondary Add is smaller than Done). Hover behaves the same across a toolbar. A
  count is the same pill wherever it appears.
- Share only within the owning domain: a style that belongs to the designer composes inside the
  designer plugin, not app-wide.

## 11. Copy is plain, and instructions are taken literally

- Labels and hints say what the person does or gets, in their words, not the system's ("remove
  the word debug"). A placeholder tells people what to write; it is not a sample answer. A failure
  states the fact and its consequence in short sentences.
- Use exactly the wording, punctuation and icon the request names. When a request states a rule
  ("is never primary coloured"), apply it as a rule rather than treat it as a bug report. When the
  target is ambiguous (the page or the tab), ask.
