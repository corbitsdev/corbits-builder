---
name: visual-qa
description: Visual craft and layout checklist to run before handing off any design or screen.
---

# Visual QA

Run this checklist on every screen before handoff.

## Layout and alignment

- Keep button heights uniform within each toolbar, form, and card row.
- Check optical alignment across icons, labels, inputs, and table columns.
- Eliminate text clipping, awkward line wraps, and horizontal overflow at every width.

## Typography and numbers

- Apply `tabular-nums` (`font-variant-numeric: tabular-nums`) to metrics, counters, prices, dates, and table columns.
- Maintain clear visual hierarchy so the primary action and key data stand out first.

## Color and surfaces

- Drive every primary surface, button, card, border, corner radius, and text color from `tokens.css` custom properties (`var(--background)`, `var(--foreground)`, `var(--card)`, `var(--primary)`, `var(--border)`, `var(--radius)`) in both light and dark modes.
- Never hardcode hex colors or opaque `body` gradients that mask `var(--background)`, so live tweaks in `Change the look` immediately update the entire preview.
- Keep the palette restrained. Reserve accent colors for primary actions and real status indicators.
- Remove decorative badges, filler pills, and nested card inception.

## Live verification before handoff

- Inspect every screen with `builder look out/index.html` (or any screen's file) at desktop (`--width 1280 --height 800`) and mobile (`--width 390 --height 540`); look serves your folder itself, so never upload a page to get an address.
- Inspect secondary routes with `builder look out/index.html --steps '[{"action":"click","selector":"a[href=\"#/screen\"]"}]'`, not just the landing screen.
- Verify every control stays inside its bordered box, top-bar navigation sits above `h1` (or sidebar navigation sits beside the main column), and left edges align.
- Reject kit defaults (orange `#e98428`, Red Hat Display), unrequested purple-indigo or opaque body gradients, and unrequested emoji across every screen.
- Check both light and dark modes where supported, and fix every visual flaw before replying.
