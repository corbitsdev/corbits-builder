---
name: create-form-factor
description: Writes a new form factor, the rules and sizes for a kind of screen the designer has none for, such as a menu bar panel, desktop window, TV or kiosk; use when none of the designer's form factors fits the product.
---

# Create a form factor

## Outcome

A form factor saved with the project, which every later design for it follows. Write it yourself, before you start the designer; do not make the design yourself or give it to another agent.

## Steps

1. Name it for the kind of screen, not the product: lowercase words joined by hyphens, such as `mac-menu-bar`. It cannot be a built-in name.
2. In your workspace, write `form-factors/<name>/FORM-FACTOR.md` and `form-factors/<name>/sizes.json`. A form factor holds only these two files.
3. Run the script with every form factor the project is for, new and built-in. It checks the files and writes `form-factors/values.json`:

   ```
   bun .skills/create-form-factor/pack.ts '[{ "is": "mac-menu-bar" }]'
   ```

4. Save them: `builder files save --values form-factors/values.json`. Then start the designer.

To change one later, edit its files and run steps 3 and 4 again. Saving replaces all of the project's own form factors, so keep each one's folder in `form-factors/`.

## FORM-FACTOR.md

About 20 short lines, each a rule a designer can follow and check:

- A title and one sentence: what the screen is, where it appears and how people use it.
- `## Layout`: columns, edges, what comes first, the smallest target and text sizes in px, and what the system draws that the design must leave out.
- `## Navigation`: how people move, go back and close it.
- `## Not on a <name>`: the habits of other screens to avoid.

Take the rules from the platform's own guidelines where you know them, and from what the person said. Leave out colors, fonts and the product's features: those come from the theme and the requirements.

## sizes.json

The sizes in CSS px that the screen is designed at. The first is the default, which the person's review pictures use:

```json
[{ "name": "panel", "width": 320, "height": 400 }]
```

Give the size of the design's own area, without a device or the rest of the desktop around it. Add another size only when the layout must change for it.
