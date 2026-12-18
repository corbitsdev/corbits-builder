---
name: create-theme
description: Creates a design's own theme in tokens.css from the person's brand and ideas; use when the assignment says the design needs a theme of its own.
---

# Create a theme

## Outcome

One intentional look in tokens.css that every screen inherits: color by role, type, spacing, corners, depth and motion. Set the tokens first, then go straight to the screens.

## Good work

- Start from the person's inputs: `brand.guidelines`, saved fonts and colors in Project values, supplied reference images or files, and their words. Use saved values as given; when revising a chosen design, keep the tokens the assignment names.
- Give the theme one clear idea and one signature detail, and replace the kit's defaults (orange `#e98428`, Red Hat Display) unless the brand uses them.
- Define a small, consistent type scale.
- Choose color pairs that read easily: at least 4.5:1 for text, 3:1 for large text, field outlines and the focus ring. In the `.dark` values, lighten surfaces as they rise and soften the primary so it does not glow.

## Facts

- styles.css shows the tokens the kit reads. The color roles: `--background`; `--card` and `--popover` for raised panels and menus; `--secondary` and `--muted` for quiet fills; `--primary` for the main action and links, `--primary-active` when pressed, `--ring` for focus; `--accent` for selection; `--destructive`, `--success`, `--warning`; `--border` for dividers, `--input` for field outlines. Each color has a `-foreground` partner for text on it, and `--muted-foreground` is secondary text.
- A saved look.font-primary leads the `--font-sans` stack, and look.font-secondary leads `--font-mono`, which sets code and figures.
- `--radius-sm` and `--radius-lg` derive from `--radius` by calc(). Depth is `--shadow-card` and `--shadow-popover`. Spacing is `--space-1` to `--space-16` on a 4px grid.
- tokens.css opens with an `@import` of each web font sheet, since CSS ignores one after a rule. `:root` holds every token and `color-scheme: light`; `.dark` holds every color and shadow token and `color-scheme: dark`. The kit and the theme toggle do the rest.
- The reply names any brand input that would not open.
