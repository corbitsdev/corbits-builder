# Contributing to Builder

Read [README.md](README.md) for the project overview and [AGENTS.md](AGENTS.md) for layering and architecture rules.

## Making a change

1. Install dependencies with `bun install`.
2. Keep changes small and focused — one logical change per commit and per pull request.
3. Use Conventional Commits (`<type>(<scope>): <description>`).
4. Run every check before opening or updating a pull request:

```bash
bun run check
bun run test
bun run test:e2e
bun run --cwd apps/web build
bun run --cwd apps/web build-storybook
```

## Pull requests

- Keep tests fast, deterministic, and isolated from your local home directory.
- Do not bypass lint or boundary rules; fix the coupling instead.
- Never commit secrets, tokens, or personal environment files.
