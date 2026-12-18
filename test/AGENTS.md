# Testing Builder

Unit tests sit next to the code they test, plugins included
(`plugins/<name>/src/<action>/definition.test.ts`). This folder holds
cross-package and end-to-end tests. A test earns its place only if it would
fail when real behavior breaks.

Assert on the state machine or structured output directly rather than on
prose rendered downstream from it (for example, test `planState`, `gateOf`,
facts, and action outcomes instead of formatted coordinator text). Keep
string assertions for code whose own contract is text, such as prompts,
filenames, or CLI output.

- `test/integration/`: architecture and boundary checks (package imports,
  workspace exports) and the dev scripts. Runs in `bun run test`; a suite on
  Postgres, like every unit test on Postgres, runs only when `PG_TEST_URL` is
  set.
- `test/e2e/`: end-to-end tests against the real hub and an isolated Postgres
  database created for each run. `wire-contract.test.ts` replays each scenario
  of `test/fixtures/wire/` against a served hub, one process per scenario
  (`support/wire-replay.ts`), and compares what the web reads with the
  recording (`support/wire-compare.ts`).
- `test/e2e/support/`: the shared harness. `in-process-hub.ts` is the real hub
  in process, migrated onto a fresh database, never served and its worker
  not started unless a test calls `startWorker`, with a signed-up person who
  calls it and helpers that seed projects, members, runs and a saved app
  through the hub's routes and services. Two write rows instead: `seedMember`
  grants a member only the project actions named, and `seedRun` records a
  specialist run's `run_action` row itself, so a test may hold several live
  runs in one slot, which `execute`'s admission would refuse. `runs.ts` reads
  runs through the hub's `RunControl`: a project's runs, one run's record,
  events and conversation, the open gates.
  `database.ts` creates and drops the throwaway databases on `PG_TEST_URL`'s
  server, for every suite that needs one. `hub.ts` boots the hub both
  harnesses stand on (`bootHub`: its own database and data folder, migrated,
  a person signed up, dropped on close even when the hub's close fails), and
  serves one with its embedded worker on the recorded model.
  `fixture-plugin.ts` installs one of the hub's fixture plugins in `plugins/`
  before the hub loads. `scripted-project.ts` drives one
  project through that served hub with every model turn scripted.
  `recorded-model.ts` is the OpenAI-compatible model server every model turn
  comes from.
- `test/e2e/builds/`: tests whose runs build an app. In CI each file runs in a
  job of its own (`e2e-builds`) on recorded tool results
  (`support/tool-replay.ts`), so no sandbox runs there; one build with the real
  sandbox runs on pushes to main in `e2e-real-build`, which installs bubblewrap
  and socat. The `e2e` jobs install them too, for the wire contract's
  `tool-approvals` scenario, which runs the coder's tools in the sandbox and in
  CI fails rather than skips when the sandbox cannot start.
- `test/seed/`: the dummy projects `bun run dev:seed` files, which the import
  skill also uses as finished examples.

## How an end-to-end test is built

An end-to-end test drives the hub through its real routes, as the interface
would, and asserts what a person or the coordinator would see: a route's
answer, a stored row, a note mailed to the coordinator. It never calls hub
internals to get past a route.

Most tests start `startInProcessHub()` once in `beforeAll`, seed the project
runs and saved app they need with `seedProject`, `seedRun` and `seedApp`, and
close the hub in `afterAll`; `test/e2e/project-values.test.ts` is a short
example. Because no worker runs, nothing seeded moves on its own: a seeded run
stays deployed, or ended when the test asks for that, so a test sets up
exactly the state it asserts on. A run's tools call the hub's features as
functions, not routes; a test of what a run may do drives it through scripted
model turns (`scripted-project.ts`), or calls the feature the tool calls
through `hub.features()`, the running hub's own composition. `settings.test.ts` drives the built web app in a
browser over the same in-process hub. A test that needs a model login builds
the hub runtime itself, as `custom-provider.test.ts` and
`oauth-model-login.test.ts` do.

## Adding a test

Put it in `test/e2e/<what-it-proves>.test.ts`, named for the behavior it
guards. Start from the in-process hub unless the behavior needs a served hub
or a browser. Seed the least state that reaches the behavior, assert on what
the person or the coordinator would observe, and close the hub so its database
is dropped.

## Running E2E tests

With the tests' Postgres running (the `builder-e2e` Compose project) and
`PG_TEST_URL` set in `.env.hub` ([docs/DEV.md](../docs/DEV.md#tests)):

```sh
bun run test:e2e
bun --env-file=.env.hub test test/e2e/project-values.test.ts
```

Each hub gets a database of its own named `builder_core_test_e2e_*` on
`PG_TEST_URL`'s server, dropped when the hub closes.

## Recorded model turns

Every model turn of an end-to-end run comes from `recorded-model.ts`, which
answers each request with the next turn of a run of the request's role, after
checking the request shows what the turn expects: the last message's role, the
text the person's message contains, the tools offered and the tool results so
far. A request that does not match fails the run with the run and turn it
diverged at.

A test scripts its turns in memory with `scripted-project.ts` (`turn`, `user`,
`results`, `say`, `call`), and `support/wire-replay.ts` builds its turns the
same way from each wire scenario's `script.json`. The one recorded project,
`test/fixtures/pipeline`, is a folder: `scenario.json` lists its runs, and each
run's `exchanges/<n>/` holds the reply (`response.sse`,
`response-headers.json`) and what the request must show (`expect.json`).

When a prompt or a tool list changes on purpose, update the turn's expectation
(or the reply, when the model should answer differently) to what the hub now
sends; a placeholder `{{bind:<key>}}` in a reply stands for a value an earlier
tool result bound with `bind`.
