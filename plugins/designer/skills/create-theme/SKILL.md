## Skill: Create a theme

Use this when your concept has no ready theme: its look is none of the Looks above, the person gave their own brand, or the person chose a design whose tokens are already seeded in designs/styles.css. A theme is a small set of decisions that every screen inherits, so make them once, on purpose, before you draw anything. A theme improvised screen by screen drifts, and the builder cannot map it. Work through these steps in order; each one leans on the one before.

When your task says designs/styles.css already holds seeded `:root` and `.dark` tokens from the person's chosen design, preserve those seeded colors, corners, fonts, spacing, and motion tokens (and the `/* builder-tokens: ... */` comment at the top of the file). Do not replace `:root` or `.dark`; build around the seeded variables and add only missing role tokens or product-specific rules below the starter component rules.

### 1. Gather what the brand already says

Collect every input that exists before inventing anything, because the person's own brand outranks your taste:

- Brand guidelines: the brand.guidelines line of the Project values in your task, as text, a link or an attached file.
- Saved fonts and colors: look.font-primary, look.font-secondary, look.color-primary and look.color-background in the same block. A saved value is a decision the person already made; use it as given and build around it.
- A website or images the person pointed to, as the instruction or the guidelines describe them.
- The instruction, the person's ideas for the look in their words, and the concept's direction.

You cannot open links, websites or attached files from your workspace. Work from what the task says of them, and name in your hand-back anything you could not see, rather than guessing at it.

### 2. Name the personality, and what it must not be

Write three to five words for how the product should feel to the people who use it, such as "calm, exact, trustworthy", and one line for what it must never be, such as "never playful or loud". Take the words from the brand and the audience, not from a trend. Every later choice is checked against these words: a color or a typeface that fights them is wrong however good it looks alone.

### 3. Build the color system by role

Choose colors for what they do, not one by one. When designs/styles.css already holds seeded colors from the person's chosen design, keep those seeded `:root` and `.dark` color tokens as given and only fill in any missing role token. Otherwise, set every token below and never rename them, because each token is a role the kit's components already use and the builder maps the names one to one:

- Surfaces: `--background` for the page, `--card` and `--popover` for raised panels and menus, `--secondary` and `--muted` for quiet fills.
- Text: `--foreground` on the page, and the `-foreground` partner of each surface and color (`--card-foreground`, `--popover-foreground`, `--secondary-foreground`, `--muted-foreground` for secondary text, and so on).
- Primary: `--primary` for the one main action and links, `--primary-foreground` for text on it, `--primary-active` for its pressed state, and `--ring` for keyboard focus, usually the primary or a clear partner of it.
- Accent: `--accent` and `--accent-foreground` for selection and highlights, a quiet tint of the primary or a second brand color.
- States: `--destructive`, `--success` and `--warning`, each with its `-foreground`. Keep them recognizable as danger, success and caution whatever the brand colors are.
- Lines: `--border` for dividers and card edges, `--input` for field outlines.

Give most of the screen to neutrals and spend the brand color on the primary action, so the eye goes where the person acts. The primary must be this brand's hue, never the kit's orange `#e98428`. Surfaces are solid colors: check_design fails any CSS gradient.

Then set the same roles again for dark mode. Dark is not an inversion: surfaces get lighter as they rise (page darkest, cards and popovers above it), and the primary usually gets lighter and a little less saturated so it does not glow.

Check contrast for every text and surface pair, in light and dark: at least 4.5 to 1 for body text and `--muted-foreground` on its surface, at least 3 to 1 for large text, `--border` and `--input` against the page, and the focus ring. Work out the ratios from the colors' relative luminance rather than by eye, and fix a pair that fails by moving its lightness, not by swapping its hue.

### 4. Choose and scale the type

When designs/styles.css already holds seeded font tokens (`--font-sans`, `--font-display`, `--font-weight-*`, `--font-size-*`), keep them as given. Otherwise, choose `--font-sans` for the voice of the product: a serif reads literary or established, a geometric sans modern, a humanist sans friendly, a monospace technical. The fonts of the design the person chose load from the font sheets that styles.css imports first; no other web font loads, so any other face is one every device has, written as a stack with fallbacks, and never the kit's "Red Hat Display" stack, which check_design fails. A saved look.font-primary leads the stack. Set `--font-mono` for code and figures, with look.font-secondary leading it when saved. Add `--font-display` only when headings carry the personality and the body would tire in that face, and then add the rules that use it.

Pick a small scale and keep to it, as the built-in themes do: about six sizes with their line heights, such as 12/16, 13/18, 14/20, 16/24, 28/36 and 32/40, and two or three weights. Tight tracking on large headings and tabular figures in tables keep a dense screen calm.

### 5. Set spacing, corners, borders and depth

These carry as much personality as color. The sheet's spacing variables, `--space-1` to `--space-16` on a 4px grid, carry the look's spacing, and new rules use them. Set `--radius` once, with `--radius-sm` and `--radius-lg` derived from it with calc(), as the themes do: 0 reads strict and serious, about 0.5rem neutral, 1rem and up soft and friendly. Decide whether edges are hairline borders, solid ink outlines or no line at all, and how raised things are: `--shadow-card` for cards and `--shadow-popover` for dialogs, menus and toasts. Keep motion short and quiet with `--ease-out`, `--ease-in-out`, `--duration-micro`, `--duration-standard` and `--duration-large`. Choose one signature, a single memorable detail such as a lead figure on a solid card or buttons that press into the page, and use it sparingly.

### 6. Prove it on real components

Before designing every screen, draw your first real screen with the parts the product will lean on: a primary and an outline button, a labeled input, a card with a figure, a table or list row, a badge in each state, and a dialog and a toast it opens. Check contrast and spacing in light and dark now, while one screen depends on the tokens, before drawing the remaining screens. Save check_design until all screens and DESIGN.md are written, because check_design validates and files the whole mockup in one pass.

### 7. Write it in the form the built-in themes take

When designs/styles.css already holds seeded `:root` and `.dark` tokens from the person's chosen design, keep the `/* builder-tokens: ... */` comment and the seeded `:root`, `.dark`, and `@media (prefers-color-scheme: dark)` blocks intact; add only product-specific rules at the end of the file.

When starting from the starter's plain kit tokens with no chosen design, replace the top of designs/styles.css in one edit, keeping every component rule below it:

- a first line `/* Tokens: names match @corbits/react-ui. <Look name>: <the idea in a few words>. */`;
- a `:root` block with every token above, plus `--radius-sm`, `--radius-lg`, `--shadow-card`, `--shadow-popover`, `--font-sans`, `--font-mono`, the motion tokens and `color-scheme: light`;
- a `.dark` block with every color token and both shadows for dark, and `color-scheme: dark`;
- a `@media (prefers-color-scheme: dark)` block whose `:root:not(.dark):not(.light)` repeats the `.dark` block, so the mockup follows the person's system setting.

Keep both blocks within the first 90 lines. Add a token of your own, such as `--font-display`, only with the rules that use it.

In DESIGN.md, add a `## Direction` section after the Overview, in the bullets the themes use: the person's words for the look and feel, the idea in a sentence, the color (the primary's hex and what it marks, and the neutrals), the type (the stacks and how headings and figures are set), the signature, and the icons. The tokens themselves are added from styles.css when the design is filed, so do not copy them in.

### 8. Check and hand back

Run check_design in its own turn after all file edits are finished. If it reports findings, fix all of them before running it again. Once check_design passes and files the design, stop and make no further edits or checks. In your hand-back, say in plain words what you decided and why: the personality words, the primary color and what it is for, the type, and the corner and depth choices, and which of them came from the person's brand or chosen design and which you chose. Name any brand input you could not see, so the person can correct the theme on the next pass.
