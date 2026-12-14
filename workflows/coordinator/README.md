# Coordinator

The project coordinator: the one agent a person talks to, whatever they want
built, changed, improved or written. It reads the project, works out what the
person wants and composes the installed plugins to get there. Specialists do
the work, checks prove it, and screens put each decision in front of the
person. The coordinator decides which action serves the request and what
instruction that action gets; the hub carries the decision out.

## Where it fits

This package only declares data and imports nothing from the runtime. The
hub's worker ([directors][entry]) reads `coordinator` from it, builds the
coordinator's director under the ref `coordinator`, binds the project's model
to its `coordinator` source on every call, and gives it the hub's tools. Each
project has one active coordinator run, which takes every message of its
conversation. Its tools belong to the hub and are fixed. Everything it can
start is a plugin (`plugins/`), so a new capability adds no tool:

- `discover`: finds plugins from the person's wording. It returns each
  specialist's actions, whether each can start now and what it needs if not,
  and the project's values.
- `execute`: starts a specialist's action, such as the coder's `change`, runs
  a check, or opens a screen, such as the writer's `approve`, and waits for the
  person's answer, which the hub records.
- `plan`: the only way the project's plan is set, from steps it writes or by
  taking up a ready-made plan such as `build-web-app`.
- `runs`: lists and stops the runs it started.
- `question`: asks the person in words and waits for the answer, which the
  hub's answers route records. A choice that an action has a screen for goes through `execute`
  instead.
- `read_artifact`: the document list and each document; it writes none.
  `read_file` reads back a tool result that was cut short.

## Layout

- `src/prompt.ts`: the system prompt. It says the coordinator is in charge of
  the conversation and the choice of action, and that Builder does everything
  after. What the coordinator can find with `discover` stays out of it.
- `src/agent.ts`: `coordinator`, a `CoordinatorDescription`: its role, the
  prompt, the logical inference source, the fixed
  tool list, an open conversation, a model failure answered as a reply rather
  than ending the run, and `execute` starting specialists as its children.

## Working on it

Prompt conventions are in [AGENTS.md][agents]. `bun run typecheck` and
`bun run test` cover it, and `bun run dev` runs it in a real project.

[entry]: https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/worker/directors.ts
[agents]: https://github.com/corbitsdev/corbits-builder/blob/main/AGENTS.md
