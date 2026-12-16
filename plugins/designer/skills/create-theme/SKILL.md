---
name: create-theme
description: Creates a design's own theme in tokens.css and DESIGN.md from the person's brand and ideas; use when the assignment says the design needs a theme of its own.
---

# Create a theme

## Outcome

The decisions every screen inherits, made before the screens: color by role, type, spacing, corners, edges, depth and motion, for light and dark, in tokens.css.

## Good work

- Start from the person's inputs: `brand.guidelines`, saved fonts and colors in Project values, referenced sites or images, and their words. Use saved values as given; when revising a chosen design, keep the tokens the assignment names.
- Write `tokens.css` and `DESIGN.md` before any HTML. Give the theme one named idea and one signature detail.
- Every generated HTML and CSS draft MUST consume the theme's CSS custom properties (`var(--background)`, `var(--foreground)`, `var(--card)`, `var(--primary)`, `var(--primary-foreground)`, `var(--border)`, `var(--radius)`, `var(--font-sans)`, `var(--space-*)`) for all primary surfaces, buttons, cards, borders, corners, and text. Never hardcode hex colors or opaque `body` gradients that override `var(--background)`, so live tweaks in `Change the look` immediately update the entire preview.
- Avoid generic defaults unless the brand asks for them: Inter, Roboto, purple-indigo gradients on white, and uniform card grids.
- In dark mode, lighten surfaces as they rise and soften the primary accent so it does not glow.
- Define a small, consistent type scale and apply `tabular-nums` to figures, metrics, and table columns.
- Prove every token on one complete screen in light and dark mode before drawing the remaining screens.

## Check it

- Work out contrast from relative luminance, in both schemes: at least 4.5:1 for body and muted text, 3:1 for large text, borders, inputs and the focus ring. Fix a failing pair by moving its lightness, not its hue.
- Look at a screen in light and dark with builder look and judge whether it carries the idea.

## Facts

- styles.css shows the tokens the kit reads. The color roles: `--background`; `--card` and `--popover` for raised panels and menus; `--secondary` and `--muted` for quiet fills; `--primary` for the main action and links, `--primary-active` when pressed, `--ring` for focus; `--accent` for selection; `--destructive`, `--success`, `--warning`; `--border` for dividers, `--input` for field outlines. Each color has a `-foreground` partner for text on it, and `--muted-foreground` is secondary text.
- A saved look.font-primary leads the `--font-sans` stack, and look.font-secondary leads `--font-mono`, which sets code and figures.
- `--radius-sm` and `--radius-lg` derive from `--radius` by calc(). Depth is `--shadow-card` and `--shadow-popover`. Spacing is `--space-1` to `--space-16` on a 4px grid; new rules use it.
- tokens.css opens with an `@import` of each web font sheet, since CSS ignores one after a rule, then a comment naming the look and its idea. `:root` holds every token and `color-scheme: light`; `.dark` holds every color and shadow token and `color-scheme: dark`; `@media (prefers-color-scheme: dark)` repeats `.dark` for `:root:not(.dark):not(.light)`.
- DESIGN.md takes a `## Direction` section after the Overview, as bullets: the person's words for the look, the idea, the color (the primary's hex and what it marks), the type, the signature and the icons. Token values stay in tokens.css.
- The reply names any brand input that would not open.
