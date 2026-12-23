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

## Debugging the installed Windows app

An installed app has no console. It keeps its own logs in `%APPDATA%\@corbits-builder\desktop\logs`: `desktop.log` (the app and the server's output, rolled over at 5 MB, three older files kept) and `chromium.log` (renderer and GPU errors). The one-time `local_token` is removed from `desktop.log`.

For more, run [`apps/desktop/scripts/launch-logged.ps1`](apps/desktop/scripts/launch-logged.ps1). It starts the installed app with its output captured under `%LOCALAPPDATA%\corbits\builder-logs\<time>\` and `BUILDER_DEBUG=1`, which makes the server append each agent command to `commands.jsonl` in the logs folder: the command as written, the text sent to the shell after Builder's rewrites, the exit code and the time. Pass `-Env @{ BUILDER_WINDOWS_SHELL = 'powershell' }` (or `gitbash`, `busybox`, `bun`) to choose the shell for the run. Commands can contain file contents, so keep `commands.jsonl` to yourself unless you have read it.

## Build versions

A tagged release says only its version. Any other desktop build says how far it is from the last tag and which commit it is, such as `0.4.0-12-g1b8d97ca`, with `-dirty` added for uncommitted changes. That version is in About, in the feedback details and in the installer's file name, so a report names the code under test. `apps/desktop/scripts/package.ts` works it out with `git describe`, so a checkout needs the tags and history (CI fetches them).

## Releasing

1. Bump `version` in `apps/web/package.json` in a pull request and merge it. The release tag, the interface and the desktop installers all take their version from that file.
2. Wait for the Publish workflow to finish on `main` for the merge commit. The release fails until the Docker image for that commit exists.
3. Push the tag `vX.Y.Z` (or `vX.Y.Z-rc.N` for a release candidate) on that commit. The Release workflow publishes the image, creates the Release and attaches the desktop installers.
4. The Release stays a draft until the installers are attached, then goes public by itself. If a job fails, nothing is public: fix it and use "Re-run failed jobs" on the run. "Re-run all jobs" tries to create the Release again, which fails because the draft already exists.
