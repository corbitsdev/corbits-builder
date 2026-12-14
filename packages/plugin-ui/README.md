# @corbits-builder/plugin-ui

Owns shared React UI primitives for plugin screen views.

## Public surface

Each module is its own subpath export:

- Screen framing: `screen` (`ScreenViewProps`), `screen-card`, `screen-actions`, `page-frame`.
- Choices and review: `choice-segments`, `comparison`, `comment`, `comment-layer`, `comments`.
- Content and forms: `markdown`, `credential-form`, `server-key-form`, `sign-in-form`.

## Connection

Built on `@corbits/react-ui`, `@corbits-builder/plugin`, and `@corbits-builder/schemas`. Plugins import these primitives so every screen matches `apps/web` styling and tokens.
