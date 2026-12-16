---
name: human-craft
description: Prevents generic LLM UI slop (eyebrows, context leakage, pulsing fake telemetry, gradients, card inception, emoji decoration, and marketing copy) so screens feel clean, restrained, and built for real humans.
---

# Human Design Craft

Every visual choice, animation, badge, border, and line of copy must serve a motivated purpose: orient the user, communicate real state, or reduce cognitive friction. If an element exists only to look busy or announce that the designer knew how to make it, delete it.

## Eight UI Smells to Eliminate

1. **Monospace eyebrows and tactical furniture:** Never stamp uppercase tracking-spaced eyebrows above headings or cards (such as `01 // OVERVIEW`, `THURSDAY, DECEMBER 18`, or `SYSTEM STATUS: OPTIMAL`). Let the heading speak for itself.
2. **Context leakage in UI copy:** Never print prompt requirements, technical architecture, or product brief text onto the canvas. Users of an internal tool never want footers or subtitles saying _"No login required — share the link"_, _"Newest first"_, _"Processed locally in your browser"_, or _"Built with SQLite"_. Write only what the person using the tool needs to act on.
3. **Fake telemetry and static badges:** Never place pulsing dots, `ACTIVE`, `LIVE`, `SYNCED`, or `VERIFIED` pills on normal or perpetual states. Reserve badges for exceptional or dynamic states (`ERROR`, `OVERDUE`, `DISCONNECTED`, `SYNCING`) and animate only active background work.
4. **Gradients and aurora monoculture:** Never apply diagonal gradients, radial glow blobs, glass scene gradients, or unrequested indigo/purple accents to page backgrounds. Use solid theme tokens (`var(--background)`, `var(--card)`, `var(--border)`) and one deliberate brand accent.
5. **Card inception and uniform boxes:** Never wrap every detail inside nested bordered cards on a repetitive equal-width grid. Separate content with whitespace, clean divider rules, and typographic scale. Give the primary workspace visual weight and keep secondary controls compact.
6. **Emoji decoration:** Never put emojis inside headings, buttons, or navigation items. Use consistent single-weight SVG icons or plain words.
7. **Performative marketing copy:** Never write startup hype or instructional filler (_Elevate, Supercharge, Unleash, Streamline, Empower, Seamless, Command center_), multi-slogan login screens, or helper sentences that merely repeat a button label. Use literal, plain-spoken nouns and verbs (_Projects_, _Open tasks_, _Save_).
8. **Second-order "tasteful AI" clichés:** Do not default blindly to oatmeal paper (`#FBF9F5`) with terracotta accents and high-contrast serifs on every tool. Match the visual system to the actual domain and the person's chosen theme.

## Pre-Delivery Audit Checklist

- **Motivation:** Every border, badge, and accent clarifies hierarchy or real state.
- **Zero eyebrows:** No decorative micro-labels above section titles.
- **Zero context leakage:** No prompt constraints, login notes, or stack explanations printed on screen.
- **Zero rainbow clutter:** Status indicators are restrained and meaningful; normal states carry no badge.
- **Direct copy:** Every heading, subtitle, and empty state uses short, plain human words with zero filler.
