<p align="center">
  <img src="https://github.com/corbitsdev/corbits-builder/raw/main/apps/web/src/assets/corbits-mark.svg" alt="Builder" width="96">
</p>
<h1 align="center">Builder</h1>
<p align="center">Build, write, edit or improve anything by talking to one assistant, without being a developer.</p>
<p align="center">
  <a href="https://github.com/corbitsdev/corbits-builder/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/corbitsdev/corbits-builder/actions/workflows/ci.yml/badge.svg"></a>
</p>
<p align="center">
  <a href="https://github.com/corbitsdev/corbits-builder/blob/main/docs/USER_MANUAL.md">User manual</a> ·
  <a href="https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md">Self-hosting</a> ·
  <a href="https://github.com/corbitsdev/corbits-builder/blob/main/CONTRIBUTING.md">Contributing</a> ·
  <a href="https://github.com/corbitsdev/corbits-builder/blob/main/SECURITY.md">Security</a>
</p>

![Builder](https://github.com/corbitsdev/corbits-builder/raw/main/docs/images/builder.png)

## How it works

1. **Say what you want.** Tell the coordinator what to build, write, edit or
   improve: an app, a command-line tool, a library, a document, research, an
   analysis, or a small change to something that exists. It asks what a
   careful colleague would.
2. **It brings in the help.** The coordinator composes specialists (a writer, a
   designer, a coder, a presenter, a worker, an analyst and any others
   installed) into a plan you can follow beside the conversation. There is no
   fixed path, and a small change stays small.
3. **Steer it.** Approve documents and designs on screens made for them, pick
   fonts and colors, answer questions, or type what you want instead at any
   point, including while something is being built. Say "just build it" to let
   it go ahead without asking.
4. **Take it.** Download the code, the design and every document.

## Quick start

**With your coding agent.** In the folder where you want Builder, run

```bash
bunx skills add corbitsdev/corbits-builder
```

then tell your agent:

```text
Set up Builder on this machine with the corbits-builder-install skill. Use Docker if I have it, otherwise my own Postgres. Tell me when you need me to do something.
```

**With Docker.**

```sh
mkdir builder && cd builder
base=https://raw.githubusercontent.com/corbitsdev/corbits-builder/main
curl -fsSLO "$base/deploy/compose.yml"
curl -fsSL "$base/.env.hub.example" -o .env.hub   # fill in each line marked Secret
docker compose --env-file .env.hub -f compose.yml up -d
```

Open http://localhost:8000. Ports, logs and running on a server are in
[SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md).

**From source**, with [Bun](https://bun.sh) 1.4.4 and Postgres 17: see
[CONTRIBUTING.md](https://github.com/corbitsdev/corbits-builder/blob/main/CONTRIBUTING.md#setup).

Then create an account and connect a model provider: log in with a ChatGPT or
xAI subscription, or add an Anthropic, OpenAI, Google Gemini or xAI API key in
the app or in `.env.hub`
([models](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md#models)).

## Docs

- [User manual](https://github.com/corbitsdev/corbits-builder/blob/main/docs/USER_MANUAL.md): using Builder.
- [Self-hosting](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md): running it with Docker.
- [Development](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md) and [Contributing](https://github.com/corbitsdev/corbits-builder/blob/main/CONTRIBUTING.md): working on the code.
- [Architecture: layers](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md#layers-and-what-may-import-what): which parts of the repository may import which.
- [AGENTS.md](https://github.com/corbitsdev/corbits-builder/blob/main/AGENTS.md): conventions for coding agents.
- [skills/](https://github.com/corbitsdev/corbits-builder/tree/main/skills): agent skills to install Builder, drive it through its API and import a repository as a project.

Builder runs its agents on Corbits Core, the npm packages
`@corbits-experimental/core*`: Core
records every run as a log, decides it in a worker and holds each question to a
person as a gate until it is answered.

## License

GPLv2 with the [AI Exception](https://github.com/corbitsdev/corbits-builder/blob/main/GPLv2-AI-Exception.md)
([LICENSE.md](https://github.com/corbitsdev/corbits-builder/blob/main/LICENSE.md)).
Contributions require the [CLA](https://github.com/corbitsdev/corbits-builder/blob/main/CLA.md).
