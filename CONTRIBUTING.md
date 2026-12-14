# Contributing

This guide takes you from a fresh clone to a running app, then through sending a change.

## Prerequisites

| Tool | Version | What it is for |
| --- | --- | --- |
| [Bun](https://bun.sh) | 1.4.4+ | Runs install, `apps/server`, `apps/web`, and all checks. |
| Postgres | 17 | Builder's database. Bring your own or run via Docker Compose. |
| Docker | any recent | Optional: runs Postgres and the server container via `deploy/compose.yaml`. |
| git | any recent | Cloning and commit hooks. |

You also need an API key, OAuth login, or local model server for at least one model provider to run a project.

## Setup

1. Clone and install:

   ```sh
   git clone https://github.com/corbitsdev/corbits-builder.git
   cd corbits-builder
   bun install
   ```

2. Start Postgres 17 (or run `docker compose -f deploy/compose.yaml up -d postgres`) and set `DATABASE_URL`:

   ```sh
   export DATABASE_URL=postgres://builder:builder@127.0.0.1:5432/builder
   ```

3. Start the server and web UI:

   ```sh
   bun run start   # starts apps/server on PORT (default 8100)
   bun run web     # starts apps/web on Vite dev server and proxies /api to UI_SERVER_ORIGIN
   ```

   For single-user local development, set `BUILDER_SINGLE_USER=1` and open the boot URL printed by `apps/server`. For multi-user mode, leave `BUILDER_SINGLE_USER` unset, set `BETTER_AUTH_SECRET`, and create an account at `http://localhost:5173`.

4. Connect a model provider on the onboarding screen or under **Settings -> Providers**.

See [USER_MANUAL.md](USER_MANUAL.md) for full usage, self-hosting, and upgrade details.

## Making a change

1. Turn on the git hooks once per clone:

   ```sh
   git config core.hooksPath .githooks
   ```

   Before each commit, the hooks run `bun run lint`, `bun run boundaries`, `bun run typecheck`, and validate the commit message.

2. Make one logical change per commit and per pull request.

3. Run the verification gate before and after your change:

   ```sh
   bun run lint
   bun run boundaries
   bun run typecheck
   bun run test
   bun run --cwd apps/web build
   bun run --cwd apps/web build-storybook
   ```

4. Commit with a [Conventional Commit](https://www.conventionalcommits.org) subject (`<type>(<scope>): <description>`, at most 72 characters), for example `fix(server): refuse a design approval for a stale version`. Do not add attribution trailers such as `Co-Authored-By`.

5. Open a pull request that explains what changed and how you verified it.

Contributions are accepted under the [Contributor License Agreement](CLA.md). Opening a pull request means you agree to it. [AGENTS.md](AGENTS.md) holds the conventions every change follows.

### Rules worth knowing

- **Tests are load-bearing.** Write tests when guarding an invariant (for example, an approval binds to an exact version or a secret never reaches a response) or verifying behavior through the API. Unit tests live beside their code.
- **Model-agnostic.** Every role runs on any supported provider and model.
- **No secrets in git.** Never commit `.env` files, keys, or tokens.
- **UI stories.** Keep Storybook stories in `apps/web/src/` current when changing components or pages, and verify with `bun run --cwd apps/web build-storybook`.

## Security

Report vulnerabilities through [SECURITY.md](SECURITY.md), never a public issue.

## License

Corbits Builder is licensed under [GPLv2 with the AI Exception](LICENSE.md).
