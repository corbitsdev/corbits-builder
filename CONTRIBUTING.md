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

## Releasing

1. Bump `version` in `apps/web/package.json` in a pull request and merge it. The release tag, the interface and the desktop installers all take their version from that file.
2. Wait for the Publish workflow to finish on `main` for the merge commit. The release fails until the Docker image for that commit exists.
3. Push the tag `vX.Y.Z` (or `vX.Y.Z-rc.N` for a release candidate) on that commit. The Release workflow publishes the image, creates the Release and attaches the desktop installers.
4. The Release stays a draft until the installers are attached, then goes public by itself. If a job fails, nothing is public: fix it and use "Re-run failed jobs" on the run. "Re-run all jobs" tries to create the Release again, which fails because the draft already exists.
