# deck.json

One JSON object: `{ "theme", "footer"?, "slides" }`. `bun .inputs/deck.js` names each wrong field and each missing or unreadable image. Contrast and text fit are yours to judge.

## theme

```json
{
  "colors": {
    "primary": "#1F6FEB",
    "secondary": "#0EA5E9",
    "accent": "#F59E0B",
    "background": "#FFFFFF",
    "text": "#1B1B1F",
    "muted": "#6B7280"
  },
  "fonts": { "heading": "Georgia", "body": "Inter" },
  "logo": { "path": "out/logo.png" }
}
```

Colors are six-digit hex; the logo is optional.

## footer

Optional: `{ "text": "Acme, board review", "slideNumbers": true }`.

## slides

Each slide has a `layout` and may have speaker `notes`.

| layout       | fields                                                                  |
| ------------ | ----------------------------------------------------------------------- |
| `title`      | `title`, `subtitle`?                                                    |
| `section`    | `title`, `subtitle`?; opens a part of the deck                          |
| `content`    | `title`, `body`: blocks                                                 |
| `two-column` | `title`, `left`: blocks, `right`: blocks                                |
| `comparison` | `title`, `left`: `{ heading, body }`, `right`: `{ heading, body }`      |
| `image`      | `image`: `{ path }`, `title`?, `caption`?, `fit`?: `contain` or `cover` |
| `blank`      | `body`: blocks                                                          |
| `free`       | `elements`, `background`?: a paint                                      |

## Blocks

- `{ "type": "paragraph", "text": rich }`
- `{ "type": "list", "ordered": false, "items": [rich, { "text": rich, "items": [...] }] }`
- `{ "type": "image", "image": { "path": "out/chart.png" }, "fit": "contain" }`

Rich text is a string, or a list of strings and runs: `{ "text", "bold"?, "italic"?, "color"?, "size"? (points), "link"? }`. A color is a theme color name such as `primary`, or hex. A link is a URL, or a slide's index from 0. A region's blocks stack in equal bands.

## Free slides

Elements sit on a 1280 by 720 pixel canvas, in order; later ones draw on top.

- text: `{ "type": "text", "x", "y", "w", "h", "paragraphs": [{ "runs": [string or { "text", "size"? (pixels, default 18), "weight"?, "color"?, "font"? }], "align"? }], "anchor"?: "top" | "middle" | "bottom", "fill"? }`
- shape: `{ "type": "shape", "geometry": "rect" | "ellipse" | "roundRect" | "line", "x", "y", "w", "h", "fill"?, "border"?: { "width", "color" } }`; a roundRect needs `radius`, a line needs `border`.
- image: `{ "type": "image", "x", "y", "w", "h", "image": { "path" }, "fit"?: "fill" | "contain" | "cover" }`
- group: `{ "type": "group", "children": [...] }`

A paint is a color, or `{ "type": "linear", "angle": 135, "stops": [{ "color": "primary", "at": 0 }, { "color": "secondary", "at": 100 }] }`. Elements may also take `shadow`, `opacity`, `rotation` and `link`; the script's messages name their fields.

Images are PNG or JPEG files, by path from the workspace root; a chart is an image a script draws.

## Example

```json
{
  "theme": {
    "colors": {
      "primary": "#6D28D9",
      "secondary": "#0EA5E9",
      "accent": "#F59E0B",
      "background": "#FFFFFF",
      "text": "#1B1B1F",
      "muted": "#6B7280"
    },
    "fonts": { "heading": "Georgia", "body": "Inter" }
  },
  "footer": { "text": "Dog walker app", "slideNumbers": true },
  "slides": [
    {
      "layout": "title",
      "title": "Approve six weeks to build the dog walker app",
      "subtitle": "For the CEO, June"
    },
    {
      "layout": "content",
      "title": "Walkers lose three hours a week to scheduling",
      "body": [
        {
          "type": "paragraph",
          "text": [
            "Owners book by text, and ",
            { "text": "40%", "bold": true, "color": "primary" },
            " of bookings change."
          ]
        },
        {
          "type": "list",
          "items": ["A shared calendar", "Reminders by text and email"]
        }
      ],
      "notes": "Lead with the cost."
    },
    {
      "layout": "free",
      "background": {
        "type": "linear",
        "angle": 135,
        "stops": [
          { "color": "primary", "at": 0 },
          { "color": "secondary", "at": 100 }
        ]
      },
      "elements": [
        {
          "type": "text",
          "x": 120,
          "y": 160,
          "w": 1040,
          "h": 400,
          "anchor": "middle",
          "paragraphs": [
            {
              "align": "center",
              "runs": [
                {
                  "text": "Approve six weeks of build",
                  "size": 56,
                  "weight": 700,
                  "color": "background"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```
