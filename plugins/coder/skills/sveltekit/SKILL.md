---
name: sveltekit
description: Svelte 5 layouts and enhanced forms in SvelteKit.
---

# Routes in SvelteKit

- A `+layout.svelte` renders its page with `{@render children()}` in Svelte 5, which replaces `<slot />`.
- A `<form>` posting to an action takes `use:enhance` from `$app/forms`, so it submits without a reload and still works without JavaScript.
