# Self-host

How to run Builder with Docker Compose. Local development with `bun run dev`
is in [DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md).
You need Docker with Compose and an API key or subscription login for at least
one [model provider](#models).

`deploy/compose.yml` runs Postgres 17 and the published hub image, which
applies the migrations, then serves the API and the UI. It needs no clone.

## Install

```sh
mkdir builder && cd builder
base=https://raw.githubusercontent.com/corbitsdev/corbits-builder/main
curl -fsSLO "$base/deploy/compose.yml"
curl -fsSL "$base/.env.hub.example" -o .env.hub
```

Replace `main` with a release tag (`v<version>`) to pin these files to that
release. Every command below runs from this folder.

## Configure

Give each secret that `.env.hub` marks its own random value, for example from
`openssl rand -hex 32`; Builder refuses to start without them. Losing or
changing the encryption keys makes stored provider keys unreadable. Every other
setting is optional and described in
[.env.hub.example](https://github.com/corbitsdev/corbits-builder/blob/main/.env.hub.example).
When a setting is missing or wrong, Builder stops at startup and lists every
variable to fix, without their values.

Behind a proxy or on a public domain, set `BETTER_AUTH_BASE_URL` to the URL
people open, and `HUB_PUBLIC_URL` and `UI_PUBLIC_URL` when they differ from
it. A plugin that signs in at a provider, such as a hosting
account, registers Builder there with `HUB_PUBLIC_URL` followed by
`/api/oauth/callback`. The provider sends the person's browser back to that
address, so it must be where a signed-in person's browser reaches Builder. If
it changes, those sign-ins have to be made again.

If a port is taken, `PORT` moves Builder (default `8000`) and `DB_PORT` the
database (default `5433`). The live preview serves each open project's app on
a port of its own from `LIVE_APP_PORTS` (default `4100-4119`), which Compose
publishes on loopback beside `PORT`. Widen the range when more projects than
that have their app open at once.

Builds run in a sandbox that reads only the system's own folders, the
project's workspace and Bun. The coder builds any kind of project, so a project
in another language, such as Rust, or one that needs another toolchain, such as
one from Homebrew, needs that toolchain's folders listed in
`SANDBOX_TOOLCHAIN_PATHS`, separated by `:`, for example `/opt/homebrew`.
Builds and the hub's checks of them read those folders and never write them,
and name their programs by full path. Builder refuses a folder that holds its
data folder or sits inside it. None is listed by default.

A saved SSH credential connects only to public addresses. Before a credential
is saved, the hub reads the server's host key, also only at a public address.
Builder refuses loopback, private-network and link-local addresses, so a
credential cannot point at the machine Builder runs on or its network. For
servers on a private network, or a test server on this machine, set
`SSH_ALLOW_PRIVATE_ADDRESSES=true`. Empty means off, and any value
other than `true` or `false` stops startup.

`PLUGIN_HINT` has the hub add a note to each message naming the plugin screens
its words suggest, so the coordinator finds a picker it might otherwise not
look for: `triggers` matches each plugin's trigger words, `fields` its handle,
groups, `when`, examples and descriptions, and `off` (the default) adds
nothing. Any other value stops startup.

`BUILDER_VERSION` picks the published image
(`ghcr.io/corbitsdev/corbits-builder-hub`): `rc` (default, the
newest release candidate), `latest` (the newest stable release), `main` (every
merge), an exact version such as `0.1.0-rc.1`, or a full commit sha.

To check that the image was built by Builder's own workflow, verify its
attestation with the [GitHub CLI](https://cli.github.com) before starting,
where `<version>` is the release you run:

```sh
gh attestation verify oci://ghcr.io/corbitsdev/corbits-builder-hub:<version> -R corbitsdev/corbits-builder
```

A release re-tags the image built on `main` without rebuilding it, so the
attestation names `main` as its source, not the release tag.

## Models

Connect a provider in the UI under **Settings → Providers**, or set its key in
`.env.hub` before starting so every workspace on this server can use it
(`SERVER_PROVIDER_KEYS=false` turns that off).

| Provider        | Connect with        |
| --------------- | ------------------- |
| Anthropic       | `ANTHROPIC_API_KEY` |
| OpenAI          | `OPENAI_API_KEY`    |
| Google Gemini   | `GEMINI_API_KEY`    |
| xAI API         | `XAI_API_KEY`       |
| ChatGPT (Codex) | Subscription login  |
| xAI             | Subscription login  |

How profiles map models to roles is in
[ARCHITECTURE.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md#models-and-profiles).

## Run it

```sh
docker compose --env-file .env.hub -f compose.yml up -d          # start
docker compose --env-file .env.hub -f compose.yml logs -f hub    # follow the logs
docker compose --env-file .env.hub -f compose.yml down           # stop, keep the data
```

Open http://localhost:8000 (or your `PORT`), create an account, then add a
provider under **Settings → Providers**, or set a provider key in `.env.hub`
before starting. With one provider, projects run on its profile; with several, each
person picks one under **Settings → Profiles**
([how the choice works](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md#model-profile-choice)).
To update, or to switch channel after changing `BUILDER_VERSION`, pull the
image and start it again; the hub applies new migrations as it starts:

```sh
docker compose --env-file .env.hub -f compose.yml pull
docker compose --env-file .env.hub -f compose.yml up -d
```

Login with ChatGPT and Login with xAI finish by sending the browser to
`localhost:1455` and `localhost:1456`, so they work only when the browser runs
on the same machine as Builder, and only one Builder at a time can hold those
ports. On a server, use API keys, or forward both ports over SSH
(`ssh -L 1455:localhost:1455 -L 1456:localhost:1456 <server>`) while logging in.

`down -v` also deletes the volumes: every account, project, document, built
app and stored provider key. It cannot be undone.

To create a machine account and workspace without the UI, set the
`BOOTSTRAP_*` values in `.env.hub` and run the `setup` service once:

```sh
docker compose --env-file .env.hub -f compose.yml --profile setup run --rm setup
```

## From source

In a clone, `deploy/compose.build.yml` builds the hub image from the checkout
instead of pulling it. Run from the repo root with `.env.hub` there:

```sh
docker compose --env-file .env.hub --project-directory . -f deploy/compose.yml -f deploy/compose.build.yml up -d --build
```

`bun run docker:up` runs the same.

The plugins are part of the image. The hub reads `plugins/` when it starts,
and the interface compiles each plugin's screens in when it is built, so a
published image runs exactly the plugins it was built with. To add, change or
remove a plugin, make the change in a clone and build the image from it as
above.

## Sandboxes

The coder and designer run every command under bubblewrap, which needs a user
namespace with its capabilities intact, mount propagation and a fresh `/proc`.
The hub service runs with `seccomp=unconfined`, `apparmor=unconfined` and
`systempaths=unconfined` for that; its capabilities stay dropped. Ubuntu 24.04
and later strip the capabilities from unprivileged user namespaces, so on such
a host (including the Ubuntu VM that Colima runs) also turn that restriction
off, and make it persist across reboots:

```sh
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
echo kernel.apparmor_restrict_unprivileged_userns=0 | sudo tee /etc/sysctl.d/60-builder-userns.conf
```

Without it every designer and coder tool call fails with
`sandbox_tool_process_failed: bwrap: No permissions to create a new namespace`
or `bwrap: setting up uid map: Permission denied`.

## Workers

The agents run in a worker. By default it runs inside the hub process
(`WORKER_MODE=embedded`) and decides up to `WORKER_CONCURRENCY` runs at once
(default `8`). To move that work out of the hub, run worker containers from
the same image:

```sh
curl -fsSLO https://raw.githubusercontent.com/corbitsdev/corbits-builder/main/deploy/compose.workers.yml
docker compose --env-file .env.hub -f compose.yml -f compose.workers.yml up -d --scale worker=2
```

- Set `WORKER_TOKEN` in `.env.hub` first, at least 32 characters, for example
  from `openssl rand -hex 32`. The hub accepts only workers that present it.
  The overlay sets `WORKER_MODE=external` on the hub, so the hub runs no agent
  of its own.
- Each worker opens the hub's database and data volume and reaches the hub at
  `HUB_INTERNAL_URL` (`http://hub:8000` on the Compose network, where
  `HUB_INTERNAL_INSECURE=true` allows plain http). It takes runs through the
  hub and posts the model's live output back to it, so people still stream
  from the hub.
- Run one hub. Live model output is fanned out in the hub's memory, so a
  second hub process would not see what workers post to the first.
- A worker runs the coder's and designer's commands under bubblewrap, so it
  needs the same unconfined settings as the hub (see [Sandboxes](#sandboxes)).
- Per-worker limits: `WORKER_MEMORY` (default `2g`), `WORKER_PIDS` (`1024`)
  and `WORKER_CPUS` (`2`).
- From source, `bun run docker:up:workers` builds one image from the checkout
  for the hub and the workers (`deploy/compose.workers.build.yml`), so both run
  the same code; add `--scale worker=2` for more workers.

Worker code is part of Builder and trusted: while a plugin's tool uses a
credential, the material is in that worker's memory.

## Logs

The hub writes JSON lines to stdout at `LOG_LEVEL` (default `info`); an
unknown level stops startup. Set `OTEL_EXPORTER_OTLP_ENDPOINT` (or
`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`) to also export logs over OpenTelemetry,
with the standard `OTEL_EXPORTER_OTLP_PROTOCOL`, `OTEL_EXPORTER_OTLP_HEADERS`
and `OTEL_SERVICE_NAME` (default: the product name).

## Traces

Set `OTEL_EXPORTER_OTLP_ENDPOINT` (or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to
send traces without logs) and the hub exports what every agent does as
OpenTelemetry traces: one trace per agent turn, with a span for each model call
and each tool call. Spans use OpenTelemetry's generative AI names, so tools such
as Langfuse read the model, token counts and tool names without extra setup.
Each span also says which project, agent role, model profile, reasoning effort
and agent package version produced it, and a project's turns share one session.
With no endpoint set, nothing is exported.

- `OTEL_EXPORTER_OTLP_HEADERS` carries the receiver's credentials.
- `OTEL_RESOURCE_ATTRIBUTES` names the deployment on every trace, for example
  `deployment.environment.name=staging,service.instance.id=builder-1,vcs.ref.head.revision=<commit>`.
- `OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true` also sends each
  model reply (text, tool calls with names and arguments, and provider-returned
  reasoning text) and each tool's arguments and result; model inputs are absent
  because run events do not carry the conversation sent to the model.
  Leave it off unless the receiver may hold project content.

For Langfuse, the endpoint is `<langfuse>/api/public/otel` and the headers are
`Authorization=Basic <base64 of public key:secret key>,x-langfuse-ingestion-version=4`.
