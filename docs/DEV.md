# Local development

For setup, see
[CONTRIBUTING.md](https://github.com/corbitsdev/corbits-builder/blob/main/CONTRIBUTING.md#setup).
To run Builder with Docker Compose, see
[SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md).
[ARCHITECTURE.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md#how-a-request-becomes-work)
explains how a request becomes work.

## Architecture in brief

| Path                                               | What it is                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@corbits-experimental/core*`                      | Corbits Core, the npm packages Builder runs, pinned to one version in the root catalog. It owns runs and their logs, directors, gates, child runs, compaction, leases and the worker that decides runs.                                                                                                          |
| `packages/run-control` and the other seam packages | The only code that imports Core: `run-control` (the Core node and `RunControl`), `agent-runtime` (agent descriptions to Core directors), `worker-host` (the worker and its ports), `inference-providers` (one inference port per provider kind) and `workspace-tools` (the file and shell tools in the sandbox). |
| `apps/hub`                                         | The server: tenancy and sign-in, projects, documents, the plan, project values, checks, credentials, the app repository and live preview, and the routes. It holds the Core node and, unless `WORKER_MODE=external`, the worker that runs every agent.                                                           |
| `packages/client`                                  | A typed client for the hub's API (`@corbits-builder/client`). It never touches the database or Core.                                                                                                                                                                                                             |
| `apps/web`                                         | The UI: Vite and React over that client, with its own small router in `src/routes.ts`. It compiles every plugin's screen views in when it is built.                                                                                                                                                              |
| `workflows/coordinator`                            | The coordinator as data: its prompt, inference source and fixed tool list; the hub's worker builds its director and supplies its tools.                                                                                                                                                                          |
| `plugins/*`                                        | One folder per plugin: a specialist with its actions, agents, skills and screens, a ready-made plan, or a skill pack.                                                                                                                                                                                            |
| `packages/plugin`                                  | The plugin contract (`@corbits-builder/plugin`): the `builder` block's types, `defineWorkflow`, `defineScreen`, `defineCheck`, `defineStarter` and the ready-made checks.                                                                                                                                        |
| `packages/plugin-host`                             | Loads, searches, checks and starts plugins for the hub; the coordinator's tools' logic and how a plan step's state is worked out.                                                                                                                                                                                |
| `packages/plugin-ui`                               | What a screen's view draws with: the view's props, the card, the actions row, the document block, the comparison and markdown.                                                                                                                                                                                   |
| `packages/app-checks`                              | The check scripts a coding or design workspace runs, which the coder and the designer ship.                                                                                                                                                                                                                      |
| `packages/publish-contract`                        | The publish contract every target keeps: the values a release, a holding and a take-down are recorded under, and the checks and plan steps every target shares.                                                                                                                                                  |
| `packages/ssh-publish`                             | The SSH release a place that publishes to a Debian or Ubuntu machine shares: its scripts and failure codes.                                                                                                                                                                                                      |
| `packages/schemas`                                 | Types and schemas shared by the hub, the client and the plugins.                                                                                                                                                                                                                                                 |
| `scripts/`                                         | Dev and verification scripts: pin checks, the commit check, the Google sign-in emulator, seeding and the repository import (`bun run import:repo`, which writes a directory as a project file the import reads).                                                                                                 |
| `deploy/`                                          | The Dockerfile and Compose files ([SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md)).                                                                                                                                                                                    |

Each role runs on the model setting its plugin declares. The person's profile
maps that setting's tier to a model, so any connected provider can run any role.
The project's conventions are in
[AGENTS.md](https://github.com/corbitsdev/corbits-builder/blob/main/AGENTS.md).
[IMPLEMENTATION.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/IMPLEMENTATION.md#who-owns-what)
says what Corbits Core, Corbits packages and Builder each own.

## Model profile choice

There is no default profile. When a project's coordinator starts, it runs on:

1. The profile the project was created with, when this server can run it.
2. Else the person's chosen profile under **Settings → Profiles**, when this
   server can run it.
3. Else, with exactly one provider connected, that provider's profile.
4. Else the coordinator does not start, and the UI asks the person to connect
   a provider or pick a profile. The project starts once one resolves.

The resolved profile is fixed for the life of the project.

`bun run dev` starts one hub process, which runs every agent in its embedded
worker. Workspaces, saved apps and tool output live under `HUB_DATA_DIR`
(`data/hub`); runs live in the database's `core` schema. Separate worker
processes are optional
([SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md#workers)).

## Adding a plugin

A plugin is a folder under `plugins/` whose `package.json` has a `builder`
block. The hub reads the folder once, when it starts. If a manifest or an action
folder is wrong, the hub refuses to start and names the folder and the field.
The interface compiles the plugins' screens in when it is built. Nothing else
registers a plugin, and no code outside its folder may name it.

A plugin imports the plugin API (`@corbits-builder/plugin`, which holds
`defineWorkflow`, `defineScreen`, `defineCheck` and `defineStarter`), the plugin
UI kit (`@corbits-builder/plugin-ui`, which holds what its screens draw with),
the shared schemas (`@corbits-builder/schemas`) and shared packages such as
`@corbits-builder/app-checks`, `@corbits-builder/publish-contract` and
`@corbits-builder/ssh-publish`. It never imports the hub, the web app, the
plugin host or another plugin, and only the hub imports the plugin host. `bun
run boundaries` checks this on every pull request. This way a plugin can be
added, renamed or removed without touching anything else.

The worker is the smallest real specialist: a manifest, a prompt and one
action, with no code of its own beyond that action's definition. A new
specialist is built the same way.

### Before you write a plugin

Apply the delete-the-folder test before you add any code outside `plugins/`: if
you remove `plugins/<name>`, the rest of the repository must still compile and
pass tests, with no orphaned hub routes, database tables, client RPCs or `host`
supplies left behind.

- Store plugin state in declared project `values`, not new hub tables or routes.
- Mutate project state through screen `writes`, run `report_values`, or a
  `defineTask` action invoked through `act`, not custom hub endpoints.
- Build screens from the generic blocks in `@corbits-builder/plugin-ui` and the
  existing `host` supplies. Do not add per-plugin keys to `HostSupplies` in
  `apps/web/src/pages/workspace/screens/screen-question.tsx` or
  `host?.includes(...)` branches in `apps/hub/src/plugins/catalog.ts`.
- Keep plugin-domain schemas inside the plugin folder rather than adding them
  to `@corbits-builder/schemas`.

### The folder and the manifest

```
plugins/worker/
  package.json
  prompt.md
  src/do/definition.ts
```

The worker's `builder` block, from `plugins/worker/package.json` with its
`examples` left out:

```json
"builder": {
  "handle": "worker",
  "runs": "specialist",
  "groups": ["research", "questions", "documents"],
  "when": "The person asks for something no other specialist's action does: research that needs looking things up on the web, a question about the project or its code, or a document such as a competitor analysis, a product comparison or a profit breakdown that needs facts from outside the project.",
  "unless": "Another specialist has an action made for the request, such as one that writes a particular document from the project's own documents, reviews a filed document, builds or changes code, designs a look, or presents the project to an audience.",
  "roles": [
    {
      "name": "worker",
      "label": "Worker",
      "model": "writer",
      "limits": "document",
      "tools": ["read_artifact", "write_artifact", "web"],
      "status": { "working": "Working on it", "done": "Finished" },
      "preferences": ["technical"],
      "filesDocuments": true
    }
  ],
  "settings": {
    "writer": { "label": "Writer", "hint": "Writes the documents.", "tier": "medium" }
  },
  "budgets": {
    "document": { "maxOutputTokens": 32768 }
  },
  "agents": {
    "worker": { "prompt": "./prompt.md" }
  },
  "actions": {
    "do": {
      "reads": ["brand.guidelines", "stack.language"],
      "writes": ["stack.language"],
      "returns": [],
      "start": { "agent": "worker" }
    }
  }
}
```

`discover` matches on `handle`, `groups`, `when` and `unless`, and the
coordinator reads them to choose. `when` says when this plugin is the right
move. `unless` says when to leave it alone even though it looks close. The
coordinator chooses between plugins from these lines alone, so both matter.
`examples` lists how a person would ask for it, in their own words. `triggers`
lists words that make the hub add a note pointing the coordinator at this
plugin's screen when a person's message uses them. The hub reads `triggers` only
when it runs with `PLUGIN_HINT=triggers`.

`reads` and `writes` name project values. Each must be a value that some
installed plugin declares under its own `values`, or the hub refuses to start.
The worker declares none. It reads `brand.guidelines`, which the writer
declares, and `stack.language`, which the coder declares, so a copy of its
manifest needs both of those plugins installed.

A plugin that brings its own value declares it by a dotted name, such as
`brand.guidelines`, with `about` (what it holds, in one line) and `type`
(`text`, `json`, `link`, `file`, or a list of them). A text value may add
`pattern`, a regular expression it must match, and `style`, the design token it
lives in once the project has a filed design. A run cannot write a value that
has a `style`.

A value that says `"private": true`, such as a link that works like a password,
is read only by someone who manages the project, by a screen's view, and by a
plugin's own tools through the run's values. For anyone else the values route
answers null. No model reads it: `discover` and an assignment name it by its
`about` alone, and `report_values` cannot save it. Only someone who manages the
project, or a plugin's own tool, saves it. A screen may read it but may not list
it under `writes`, because an answer reaches the coordinator. No check may prove
what it holds, because evidence reaches models.

`credentials` declares the keys a plugin's tools use. Each goes under the handle
its tools resolve it by, with `about` (what the person reads) and `screen` (the
plugin's screen with the form that saves it). How a credential is sent sets its
kind. An http credential adds `origin`, the https origin it may be sent to, and
`sends`: `"bearer"` or `{ "header": "...", "prefix": "..." }`. An ssh credential
says `"sends": "ssh"` and has no origin. Its screen draws `ServerKeyForm` from
`@corbits-builder/plugin-ui/server-key-form`. The hub makes the key and keeps
its private half. The person gives the public half to their hosting provider and
types the server's address, through
`/api/tenants/:tenantId/server-keys/:name/{key,bind}` ([how the hub makes and
saves
it](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md#hub-made-server-keys)).
The tool's `ssh` credential then runs commands on that server only, pinned to its host key. While the key
is missing, starting an action whose agent's tools use it opens that screen
first. The exception is when the value that `notNeededWhile` names is set, for a
plugin that can also work without a key: its tools find the key unbound and work
that way. `plugins/cloudflare` does both:

```json
"credentials": {
  "cloudflare": {
    "about": "Your Cloudflare API token",
    "origin": "https://api.cloudflare.com",
    "sends": "bearer",
    "screen": "account",
    "notNeededWhile": "cloudflare.terms"
  }
}
```

A bearer credential may add `signIn`, so the person can sign in at the provider
instead of pasting a key. Its `authorize`, `token` and, when the provider has
one, `revoke` are the provider's addresses. `scopes` is what is asked for, and
`client: { "register": ... }` is where the hub registers once for a client id.
Each address is https with no user, query or fragment. The optional `account`
says where the provider's token answer names who signed in, as dot-separated
keys: `{ "name": "info.team_name", "id": "info.team_uuid" }` for an answer with
`info: { team_name, team_uuid }`. The hub stores those two as text beside the
token, so the person sees which account is connected. Never point `name` at an
email.

The screen may still take a pasted key: it draws `SignInForm` from
`@corbits-builder/plugin-ui/sign-in-form` beside `CredentialForm`, passing the
credential's name, its declaration and the host's `credentials` supply, which
the screen lists under `host`. Its button opens
the provider's page in a new tab, waits for the hub to save the sign-in, then
calls `onSaved`. Once a sign-in is saved, the form shows the account with "Sign
in again" and "Disconnect". An optional `warning` line above Disconnect can say,
for example, what still costs money there. A sign-in is saved in the project
only. The hub's `HUB_PUBLIC_URL` must be where the person's browser reaches the
hub, because the provider sends them back there.

A tool that calls with a credential the person may have signed in for uses
`signedInHttpJson` from `@corbits-builder/plugin/http-json`, passing
`credential: () => context.credentials.http(handle)`. A 401 is then retried
after about 2, 5 and 10 seconds, resolving the credential again each time, in
case the token was renewed just as the tool called. After that it is thrown as
`CredentialRefused` (its `refusalCode` is `try_again`), and the tool answers it
with one of its own fixed codes. An unbound credential fails as
`credential_unbound`. `mediatedHttpJson` makes one call with a pasted key, whose
401 is thrown at once. Both take `method` (GET, POST, PUT or DELETE) and never
follow a redirect. It answers `undefined` for a 2xx with
no body. For a refusal, it puts the provider's own `message` on the error's
`words` as one short printable line, kept out of its `message`. A provider
client therefore needs no fetch of its own.

The hub makes an ssh credential that says `"provisioned": true` instead of
`screen`, for the plugin's own actions; no person types it. An action that lists
it in `provisions` starts without it. Any other action of the plugin whose
agent's tools use it is refused while it is missing, in words that name the
actions that provision it, and no form opens. Every name in `provisions` must be
a provisioned credential of the same plugin, and every provisioned credential
needs an action that provisions it. Plugins that declare the same credential
must agree on how it is sent and how it is obtained. Only the credentials an
agent's tools module declares hold back the actions that start that agent. The
hub reads them from the module when the catalog loads, and stops if a tools
module uses a credential its plugin does not declare. The fixture
`apps/hub/src/plugins/fixtures/hoster` declares one of each, with an agent that
binds only the provisioned key.

The role is the worker's agent as the hub runs it. `model` names a model setting
and `limits` names an output budget, each declared here or by the hub. A plugin
that shares a setting with another plugin declares it the same way, so neither
depends on the other being installed. `tools` picks from the hub's
`read_artifact`, `write_artifact` and `web`. `preferences` lists, by their ids
in `apps/hub/src/config/preferences.ts`, the person's preferences that go into
its assignment.

`agents` asks the host to build an agent from `prompt.md` and the role alone. An
action that starts it with `start: { agent: "worker" }` gets the host's default
starter. That starter's assignment holds the instruction, each other input field
on its own line, what is filed in the project, the kind to file under for each
`filed:` fact the action returns, and the skill packs that apply. A specialist
that needs its own assignment declares `starters`: under an agent's name, a
module whose default export is a `defineStarter`. Its actions still start the
agent with `start: { agent: "<agent>" }`, adding any options that starter takes.
The writer is the example to copy.

The manifest also needs the usual package fields and a dependency on the
contract, as the worker's has: `"@corbits-builder/plugin": "workspace:*"`,
`"@corbits-builder/schemas": "workspace:*"` and `"arktype": "catalog:"`. Run
`bun install` after adding the folder, since `plugins/*` is a workspace.

To let a workspace turn a specialist on or off in Settings without writing a
settings module, add `"toggleable": true` to its `builder` block. A specialist
that also needs workspace-level settings declares `"pluginSettings":
"./src/settings.ts"`, a module whose default export is `defineSettings(...)`
from `@corbits-builder/plugin` (its title, default `enabled` flag, optional
coordinator guidance, and typed fields with defaults and controls). Screens and
tasks read a resolved setting through `project.setting(key)` on `ProjectRead`.

### One action

An action is the folder `src/<action>/`. Its `definition.ts` holds the input
schema and the words the coordinator reads. This is the worker's
`src/do/definition.ts`:

```ts
import { defineWorkflow, Instruction } from "@corbits-builder/plugin";
import { DocumentKind } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";

export default defineWorkflow({
  input: type({
    "+": "reject",
    instruction: Instruction,
    "kind?": DocumentKind,
    "title?": type("string > 0").atMostLength(512),
  }).narrow(
    (task, ctx) =>
      (task.kind === undefined) === (task.title === undefined) ||
      ctx.mustBe("given a kind and a title together, or neither"),
  ),
  describe: {
    summary:
      "Has an agent do the task and report back. The agent can look things up on the web, read the project's documents, attached files and code, and file a document. With a kind and title it files the result as a document under that kind; without them its report is the answer.",
    when: "Nothing else fits the task: research on a company, product or library, a comparison or breakdown with facts from the web, an answer about the project or what its code does. Give a kind and title when the result should be filed as a document; leave them out for a question, whose answer comes back in the reply.",
    unless: "One of the other specialists' actions fits the task.",
    fields: {
      instruction: {
        about:
          "What to do and what to hand back. The agent knows nothing of the conversation, so put in it everything the person said that it needs.",
      },
      kind: {
        about:
          "Only when the result should be filed: a short lowercase slug naming the document, such as competitor_analysis; the same kind revises the filed one. Give title with it.",
      },
      title: {
        about:
          "Only with kind: the document's title as the person will read it.",
      },
    },
  },
});
```

The type requires a description for every field. The descriptions are the
action's guidance in `discover` and the words of every refusal, so write them
for a model that knows nothing but what they say. `Instruction` refuses an
instruction shorter than forty characters, so the coordinator gets a refusal
it can act on instead of a placeholder.

The manifest entry says what the folder cannot:

- `requires` lists alternatives, each a set of facts that together let the
  action start.
- `returns` lists the facts its finished work makes true.
- `reads` and `writes` name the project values the run is given and may save.
- `provisions` names the provisioned credentials of the same plugin that its run
  starts without and may have the hub make, prove or revoke (above).
- `writesToFolder` names one folder of the app's code that its run may save
  files into with `saveFolder` (below).
- `seedsStarter` marks a first build of the project's code: the hub commits
  the app starter its run saved as `stack.starter` as the project's first code
  before the run's workspace opens, and the run writes the project's checks.
- `presents` names the screens of the same plugin that show what it made.
- `done` names the checks of the same plugin that must pass before its reply
  goes out.

A fact the action needs or makes must be one the hub works out, one a check
returns, or a template on an input field such as `filed:{kind}`. The catalog
refuses any other.

A check's entry may also say `rerun`: when the hub runs it again on its own
after a saved change made its latest record stale.

- `"never"`, the default: it runs only when someone asks.
- `"change"`: it re-runs whenever anything it read changed, as a `ready` check
  does, so a coder's fix is checked without anyone asking.
- `"value"`: for a check whose fact follows a project value. It re-runs whenever
  a value it read is saved or cleared, never for a change to the app or a
  document alone, and the re-run only asks whether the fact holds now. A pass is
  recorded and the coordinator is told. A failure leaves no record and no note,
  because the stale record already says the fact does not hold. So a publish
  target's `live` check passes on its own once its tool records a release. A
  release to another target, a take-down that clears it, or an edit to the app
  drops its fact without a failed step.

A run that the person or the coordinator asks for records its failure as always.
So does a `"change"` check that fails after a change, since that failure is
news. Only a check with a record re-runs: one never run has read nothing.

### A screen

An action with a `view.tsx` is a screen. The project plugin's `hand-over` is
the smallest: its manifest entry is `"hand-over": {}`, and its folder holds a
schema, a definition and a view.

`plugins/project/src/hand-over/schema.ts`:

```ts
import { type } from "arktype";

// Who decides the project's approvals: the person, or Builder on their behalf.
const Decides = type("'person' | 'builder'");

// Who decides now, so the screen offers the other way.
export const Input = type({ "+": "reject", decides: Decides });

// Who decides from now on.
export const Output = type({ "+": "reject", decides: Decides });
```

`plugins/project/src/hand-over/definition.ts`:

```ts
import { defineScreen } from "@corbits-builder/plugin";
import { Input, Output } from "./schema.ts";

type Decides = (typeof Output.infer)["decides"];

export const text = {
  title: "Ask before each step?",
  handOver:
    "Builder will carry out each step of the plan without stopping to ask for your approval. You can change anything afterwards, or turn this off at any time.",
  handedOver:
    "Builder is going ahead without asking you. Turn asking back on and it will stop for your approval before each step again.",
  goAhead: "Go ahead without asking",
  keepAsking: "Keep asking me",
  askAgain: "Ask me again",
  keepGoing: "Keep going without asking",
  orWrite: "Or write below what you want instead.",
  settled: (decides: Decides) =>
    decides === "builder"
      ? "No, go ahead without asking"
      : "Yes, ask before each step",
};

export default defineScreen({
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  describe: {
    says: {
      label: () => "Who decides the approvals",
      chose: (output) =>
        output.decides === "person" ? "You decide" : "Builder decides",
    },
    summary:
      'Tells the person that Builder will carry out each step of the plan without stopping to ask for their approval, with one button to hand their approvals over and one to keep being asked. Opened while approvals are already handed over, it offers to ask them again. The answer is { decides: "builder" } or { decides: "person" }, and Builder has then set the project to match. If they write back instead, what they wrote is their answer.',
    when: "The person says to just build it or to stop asking, or wants to be asked for their approval again.",
    unless:
      "They already answered this screen for what they asked, or they want only one document approved now.",
    fields: {
      decides: {
        about:
          "Who decides approvals now, as the Document approvals line of the person's standing settings says; read_artifact lists those settings.",
        choices: {
          person: "the person approves each document now (Off)",
          builder: "approvals are left to Builder now (On)",
        },
      },
    },
  },
  prefers: {
    agent_decides_approvals: (output) =>
      output.decides === "builder" ? "yes" : "no",
  },
});
```

`prefers` sets a preference for the project from the answer, and the hub sets it
when the answer arrives. A screen may also declare:

- `writes`: the project values its answer saves, each a function of the answer
  that returns the value (any JSON for a `json` value, text for a `text` one,
  `null` to clear it, or `undefined` to leave it as it is).
- `approves`: the documents it approves at the version shown.
- `settles`: whether the answer finishes the screen's plan step; without it,
  every answer does.
- `declines`: whether the answer declines the screen's plan step, the same as
  declining it on the plan.
- `heldBack: true`: marks the one installed screen the host opens (never the
  coordinator) when a plan step's plugin is turned off in Settings.
- `validate`: the fields of a well-typed input it still cannot show.
- `data`: the schema of a `data.json` it ships.
- `places`: where in the room it shows.

Its manifest entry may say what it `requires`, the values it `reads`, the facts
its answer `returns`, and what the interface itself supplies it under `host`.

`places` lists each place the screen fills, each with what it needs there, and
the room draws exactly those. A definition without a `places` field shows as a
card in the prompt box, as `hand-over` does. The hub refuses `places: {}`, and a
screen that asks a question always has a `prompt-box`. The places share only the
draft and the prepared input:

- `main-pane`: the view over the room's main pane, opened from the prompt box
  for a question, or from its entry for a screen shown on its own.
- `prompt-box`: `size: "md"` draws the view as a card in the box. `size: "sm"`
  draws only its decision's controls, so it needs a `main-pane` for the view,
  and it is refused on a screen with a `state`, which asks no question. `reply`
  is what the box asks while the screen waits. `decision`, when the answer is to
  accept or send back, names accept and, optionally, `sendBack`. It declares
  `offer`: a pure function from the input, what was prepared, the resources the
  host supplies and the draft, to what accepting and sending back answer, or why
  it cannot be accepted yet. The host works it out and draws the controls
  without the view.
- `top-right`: an action at the top right of the room. It declares `status`,
  which says from the screen's state where it stands, and opens the screen's
  main pane. It needs a `state` and a `main-pane`.

The designer's review fills `main-pane` and `prompt-box` at `sm`, so the
mockup covers the page and Approve stands in the box.

A screen may instead show on its own, with no question. Its definition's `state`
runs in the hub each time a person reads the plan. It returns what the view
draws, or `undefined` while the screen should not show. Its `main-pane` is a tab
of the project view; without a `places` field it is a card in the prompt box.
`state` reads the project as `ProjectRead`: its values (a private one only for
someone who may manage the project), workspace settings through `setting(key)`,
facts, plan steps and the ready-made plans on the plan, the hub's time, the
saved app's version, whether the coordinator is mid-turn, the coordinator's
runs, the screens of open questions, and the ready-made plans a group lists.
`changesAt` says when the clock alone next changes the state, and the room
reads it again then. The browser never saves the state. A `top-right` entry's
`status` also runs in the hub. It says from the state where the screen stands,
in a word or two, and the room shows that at its place and opens the tab from
it. Both standalone screens and open question screens (through `ScreenHost`)
receive `act(action, input)` as a prop so a view can run its plugin's
`defineTask` actions in the hub mid-screen, updating declared project `values`
(and optionally sending the coordinator a note) without closing the question.

A screen that asks a question may be prepared in the hub the same way. Its
definition's `fromProject(input, project)` reads the project as `state` does,
each time a person reads the plan, and returns what the view draws for that
question. The browser never saves it, and the screen is prepared nowhere else.

The view is a React component. It gets everything as props, typed by
`ScreenViewProps` from `@corbits-builder/plugin-ui/screen`, and never touches
the run or the network. `plugins/project/src/hand-over/view.tsx` draws with the
shared card and actions row so it reads like every other screen:

```tsx
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { Button } from "@corbits/react-ui";

import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { text } from "./definition.ts";
import type { Input, Output } from "./schema.ts";
import styles from "./view.module.css";

type Decides = (typeof Output.infer)["decides"];
type Props = ScreenViewProps<
  typeof Input.infer,
  typeof Output.infer,
  typeof Input.infer
>;

export function HandOver({ prepared: { input }, submit, answer }: Props) {
  if (answer !== undefined)
    return (
      <ScreenSettled asked={text.title} answer={text.settled(answer.decides)} />
    );
  const asking = input.decides === "person";
  // The way the person is offered first, then staying as they are.
  const choices: readonly { label: string; decides: Decides }[] = asking
    ? [
        { label: text.goAhead, decides: "builder" },
        { label: text.keepAsking, decides: "person" },
      ]
    : [
        { label: text.askAgain, decides: "person" },
        { label: text.keepGoing, decides: "builder" },
      ];
  return (
    <ScreenCard
      title={text.title}
      actions={
        <ScreenActions note={text.orWrite}>
          {choices.map(({ label, decides }, index) => (
            <Button
              key={decides}
              type="button"
              size="sm"
              variant={index === 0 ? "primary" : "outline"}
              onClick={() => void submit({ decides })}
            >
              {label}
            </Button>
          ))}
        </ScreenActions>
      }
    >
      <p className={styles.about} data-slot="hand-over">
        {asking ? text.handOver : text.handedOver}
      </p>
    </ScreenCard>
  );
}

export default HandOver;
```

A plugin with a view depends on `@corbits-builder/plugin-ui`,
`@corbits/react-ui` and `react`, as the project plugin's manifest does.

### Tests and running it

Unit tests sit next to the code they test, such as
`plugins/project/src/setup/definition.test.ts`, and `bun run test` runs every
one under `plugins/`. The hub's catalog tests load the real plugins folder, so
a wrong manifest also fails `bun run test`. Run one file with:

```sh
bun test plugins/project/src/setup/definition.test.ts
```

To try a plugin in a real project, run `bun run dev`. Restart it after adding
or renaming a plugin: the hub reads the folder only when it starts, and the
interface bundles the views only when it builds.

### A skill pack for a specialist

A skill pack is guidance a specialist's agent opens when its work calls for it.
Its whole plugin is a manifest and a folder of markdown files, as
`plugins/rust-skills/package.json` shows:

```json
"builder": {
  "handle": "rust-skills",
  "runs": "skills",
  "extends": "coder",
  "when": "The project is written in Rust, or the work adds Rust code.",
  "skills": "./skills"
}
```

The host lays each pack's files read-only into the agent's workspace under
`.inputs/skills/`. The assignment lists one line for each pack, its `when`, so
the agent reads only the packs that apply. `extends` names the specialist, or a
pack this one narrows, as `react-router-skills` extends `web-app-skills`. A
narrowing pack sits inside the one it narrows. `actions` limits a pack to some
of the specialist's actions. The coordinator never sees packs.

### A starter for the coder

A starter is code a first build begins from. The coder's starters are declared
under `appStarters` in `plugins/coder/package.json`, and its `build` action
offers each by name. The `bare` starter:

```json
"bare": {
  "about": "A TypeScript project on Bun that is not a web app, such as a command-line tool, a library, a script or a service: one package with tests and no framework.",
  "folder": "starters/bare",
  "setup": "bun install --frozen-lockfile",
  "checks": [
    "bun install --frozen-lockfile",
    "bun run build"
  ],
  "setupFailed": "If it says the lockfile is frozen, bring bun.lock up to date with install_packages, naming the packages the output says changed at the versions package.json gives them."
}
```

`folder` holds the files written as the project's first code. Give it an
`AGENTS.md` that tells the coder where each kind of code goes, and a
`CHECKS.txt` that lists the commands proving the code, one per line, as both
starters do. Every coder's reply waits until `check-stack` passes, and
`check-stack` fails when `CHECKS.txt` is missing or empty.

`setup` prepares a fresh workspace, and `setupFailed` says what an agent can do
when setup fails. `checks` are the commands that prove the code. They are saved
as the project's `stack.checks`, and the coder's `builds` check runs them before
a build or change counts as finished. `run`, when the program serves something
to open in the browser, says how it starts and on which port variable, as the
`web-app` starter's does. `production`, when the program can be published, gives
the commands that install, build and start it where people use it, the port
variable it answers on, and the folders (from the app's root) that hold what
people entered and must survive each release. It is saved as the project's
`stack.production`.

A publishing tool that needs built output instead of source, because there is no
server to build on, asks the hub for it. `GET
/api/tenants/:tenantId/projects/:projectId/app/build-archive?path=client/dist`
(`build` of `runHub` in `@corbits-builder/plugin/run-hub`) runs the project's
own `install` and then `build` against the saved app in the checks' sandbox. It
answers with a zip of only the named paths, and the version built in
`x-builder-app-version`. The caller names no command and sees none of the
build's output, only a fixed code when it fails. The build gives up after five
minutes.

No two plugins may declare a starter of the same name.

### A target to publish to

A target the app can be published to is a specialist in the `publish` group with
a ready-made plan that ends on `published:<handle>`. Two examples are
`plugins/server` with `plugins/server-publish`, and `plugins/cloudflare` with
`plugins/cloudflare-publish`.

Its agent's tools are `fixedTools` from `@corbits-builder/plugin/tools`. Each
takes no input and answers `{ ok: true, ... }` or one of the plugin's fixed
codes with a few typed fields, never the target's own output. Anything a tool
throws becomes `builder_unavailable`. A tool reaches the hub through `runHub`
from `@corbits-builder/plugin/run-hub`, with the run's own credential, for the
values its action reads, `record` for the values it writes (null clears one),
the saved app's source, and its production build. The tool records
`publish.release`, and `publish.keep` for an app the person must still keep.

An action that declares `"writesToFolder": "<folder>"`, a path from the app's
root, can write files to that folder in the saved app: its run calls
`saveFolder({ path: text })`. Paths are inside the folder, and one call takes up
to 1 MiB. The hub adds and replaces files and deletes none, and writes nothing
when main already holds them. It answers `{ version }`, the saved app's version
that holds the files, or `{ refused }`:

- `folder_not_writable`: the run's action can write to no folder.
- `app_not_filed`: the app repository holds no app.
- `app_being_written`: a coder is at work.

`savedNewVersion` from `@corbits-builder/publish-contract/folder` saves a
target's folder and answers the new version it made, if any. A save the hub
refuses or cannot answer never fails the publish. `settingsFile`, from the same
module, writes the folder's `settings`. The SSH release and `plugins/cloudflare`
both use them.

When an action lists a credential in `provisions`, its run has the hub make that
server key, through these calls on the tool's `context.hub`. Only a live run of
such an action may make them.

- `serverKey(name)` answers `{ publicKey, label, state, address? }`. The first
  call makes the pair and a label (`builder-` and 12 random letters and digits)
  to name the server by where it is rented; later calls answer the same. `state`
  is `issued`, `bound` once the key signed in, or `lost` when the credential was
  revoked since.
- `heldServerKey(name)` answers the same without making one, or
  `undefined` while none was asked for (`server_key_not_issued`).
- `bindServerKey(name, { host, hostKey })` takes the server's public IP address
  and the SHA256 fingerprint of the host key it must present. A refusal of
  `server_unreachable`, `server_refused_key` or `server_host_key_mismatch` may
  clear once the server is up, so the tool tries again within its own window
  (`waitingWithin`). The call itself waits up to 45 s, longer than the hub's 20
  s sign-in. With `SSH_ALLOW_PRIVATE_ADDRESSES` on, it also takes a
  private address and a `port`, for a server on this machine.
- `revokeServerKey(name)` forgets the key the plugin made and revokes the
  credential it became.

A key or credential of that name that a person or another plugin made is
refused as `server_key_taken`.

The target's `live` check is one line:

```ts
export default defineCheck({
  describe: { summary, when, failed },
  run: publishedCheck(TARGET, {
    notPublished: "The app is not published on Cloudflare",
    earlier: "Cloudflare holds an earlier version of the app",
  }),
});
```

`publishedCheck` compares the recorded release with the saved app's version and
contacts nothing. So it says what was published, not that the target still
serves it. Its manifest entry says `"rerun": "value"`, so recording a release
ends the publish plan.

Taking the app down needs three more pieces:

- A `removable` check, with `"rerun": "value"` and `"skip": "never"`, returning
  `removable:<handle>`. Its run is `removableCheck` from
  `@corbits-builder/publish-contract`, called with `TARGET` and the two
  sentences it fails with, `notAsked` and `earlier`. The answer on the `publish
  take-down` screen is `{ target, release?, holding? }`, with the `at` and the
  `since` the person was shown. The check passes only while that answer names
  this target and the release and holding recorded for it now are the ones
  shown. `"skip": "never"` keeps the person from skipping it, since a skipped
  check's fact counts.
- A `remove` workflow action that `requires: [["removable:<handle>"]]`, reads
  and writes the values its tools do, and starts its own agent, such as
  `server-remove`. That agent has its own prompt and a tools module
  (`src/remove-tools.ts`) that holds only the tools that take the app down and
  look. Agents of one plugin may share its role, but only a plugin whose starter
  uses `startAlone` gets one run at a time that way. On the hand-connected
  server, the release script's lock answers `busy` instead, so two runs never
  work on the server at once. The action's definition gives every input field a
  default, since a take-down starts on no input. Its `says.removes` holds what
  the person reads before they agree: `what` goes, and whether what people
  `entered` in the app is destroyed or kept. Its tool clears `publish.release`
  only when the release is this target's, and `publish.holding` only once the
  provider confirms what it held is gone.
- `"takeDown": { "plugin": "<handle>", "action": "remove" }` in the plan, and a
  paragraph in its guidance: open `publish take-down` with the plan's handle,
  then run `<handle> removable`, then start `<handle> remove`.

The person's go-ahead to publish is the publish plugin's, not the target's.
`publish confirm` saves `publish.go-ahead` (`{ plan, at }`, dated by the hub).
`publish agreed`, the publish plugin's own check, makes `agreed:publish` hold
from that answer until a release is recorded after it, the person chooses
another plan, or they agree to a take-down, which clears it. An answer's saved
values cannot read the saved app's version, so the release recorded after the
go-ahead is what shows that the publish it allowed went out. The plan's guidance
runs `publish agreed` before opening the confirm, and carries on under it
through an attempt that fails, is blocked or needs another step first. No
publish action requires it.

The publish agent's own tools never take the app down.

A target that publishes to a Debian or Ubuntu machine over SSH builds on
`@corbits-builder/ssh-publish`, as `plugins/server` does. Its publish tools are
`sshReleaseTools`, named and described in its own words. Its remove tools call
`unpublish` and `status`, each with its own target handle and with
`sshReleaseDeps` over its own `ssh` credential. Its `ready` check runs
`productionReady` from `@corbits-builder/publish-contract`. A release saves the
publish folder where its action's `writesToFolder` says (above). Every target's
take-down tool checks the person's go-ahead for itself with `takeDownAgreed`
from `@corbits-builder/publish-contract`, and answers `not_agreed` without it,
as `unpublish` does.

To add a target that rents the machine for the person, instead of publishing to
one they connected, copy `plugins/digitalocean` with
`plugins/digitalocean-publish`. Its account key declares `signIn`. Its server
key is `provisioned`, listed in `provisions` by its `create` and `remove`
actions. Its `create` tool records `publish.holding` before it asks the provider
for a server, and binds the hub's key with `serverKey` and `bindServerKey`. Its
take-down and status tools only read the key, with `heldServerKey`. Its `remove`
action deletes the server, so its `says.removes` says that what people entered
goes with it. Its three agents, which make, publish to and delete the server,
share one role. They start through the plugin's starter (`src/start.ts`), which
uses `startAlone`, so one run at a time works on the server. The provisioning
steps in `src/provision.ts` reach the provider only through the seam in
`src/vendor.ts`, which the plugin's tests fake. A second renting target would
need that seam moved to a shared package. Its tests run against a fake that
answers as DigitalOcean's API was recorded to answer, never the real one.

### A ready-made plan

A ready-made plan is a manifest and a guidance file. Its steps name other
plugins' actions in order. Taking it up copies them onto the project's plan as
one group with their gates. `plugins/build-web-app-express/package.json`:

```json
"builder": {
  "handle": "build-web-app",
  "runs": "plan",
  "groups": ["build", "plan"],
  "when": "The person brings an idea for a site or app that people open in a browser, and wants it planned, designed and built.",
  "unless": "The project already has an app, or the person wants only one piece of the work, such as a mockup.",
  "guidance": "./SKILL.md",
  "steps": [
    { "plugin": "writer", "action": "write-requirements", "title": "Write the requirements", "requires": [] },
    { "plugin": "designer", "action": "mockup", "title": "Design the look", "requires": ["filed:product_requirements"] },
    { "plugin": "writer", "action": "write-build-plan", "title": "Write the build plan", "requires": [] },
    { "plugin": "coder", "action": "build", "title": "Build the app", "requires": [] },
    {
      "plugin": "writer",
      "action": "write",
      "title": "Write the user manual",
      "optional": true,
      "requires": ["app_exists"],
      "input": {
        "kind": "user_manual",
        "title": "User manual",
        "instruction": "Write a user manual for the app as built: what it is for, how to get started, each screen and task step by step in plain words, and answers to the questions a first-time user is likely to ask."
      }
    }
  ],
  "ends": "app_exists"
}
```

A step's `requires` is advice, and `optional` lets the person decline it.
`after` (`{ "plugin": "...", "action": "..." }`) names an earlier step of the
same plan that must finish before this step runs. `approval` (`{ "of":
["build_plan", "design"], "when": "optional" }` in `plugins/build-web-app`) is
the one way a step waits for the person; see [the
plan](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md#the-plan).
`ends` names the fact that ends the plan, after which the project stops
following it.

A plan that publishes may say `takeDown: { "plugin": ..., "action": ... }`, the
workflow action that takes down what it published. That action takes no input of
its own, and what the person is told it takes down comes from its
`definition.ts` (`says.removes`). Such a plan's `description` is the one line
`publish choose` lists it by (what the person gets, what it costs and who
bills). Its `firstRun` is what `publish confirm` shows before the app first goes
out through that plan: where it goes and the one thing to know first, such as an
address that is not secure (https) yet. Neither is shown again for changes. A
plan that publishes names `"steps": "./steps.ts"`, a module whose default export
is `publishSteps(...)` from `@corbits-builder/publish-contract`, so each plan
keeps the order every publish plan shares: the target's ready check, the
go-ahead on `publish confirm`, any steps that make something, the publish, then
`live`.

The catalog refuses:

- a step that names an action no installed plugin with that handle has;
- a `takeDown` that is not a workflow action of every installed plugin with that
  handle, or that does not start on no input;
- a step whose `requires` names a fact only a screen's answer makes true;
- a step the person may not decline that needs a fact only declinable steps in
  the same plan make.

This plan shares its handle with `plugins/build-web-app`, which says `"default":
true`. A project uses the one its `plugins.build-web-app` value selects.

### A designer theme

A theme is a folder under `plugins/designer/themes/`, named for its id. It holds
a `DESIGN.md` of the theme's foundations and a `designs/` folder. That folder
holds `styles.css`, which seeds a design workspace, and an `index.html` sample
to preview it. Copy an existing theme's folder and keep its stylesheet's token
names, which the starter's `DESIGN.md` and the coder rely on. Then add a look
that starts from it to `design.looks` in `plugins/designer/package.json`:

```json
{
  "id": "console",
  "label": "Console",
  "theme": "console",
  "direction": "Dark in both modes, monospace for every figure, a condensed sans for labels, color only for state and one acid lime action, KPI tiles with sparklines and a live event stream beside a dense table; for monitoring, data and developer tools."
}
```

The coordinator reads the looks in the mockup action's guidance and the
designer reads them in its Looks skill, both from this one list. The catalog
refuses a look whose `theme` is not a folder under `themes/`.

## Tests

```sh
bun run lint
bun run format:check
bun run typecheck
bun run test          # unit and integration tests, plugins included
bun run pins:verify   # pinned dependency versions
bun run boundaries    # import rules between layers
bun run environment:verify # example env files match the schemas
bun run test:e2e      # end-to-end tests against an isolated Postgres
```

Every test that needs Postgres creates a database of its own, named
`builder_core_test_*`, on the server `PG_TEST_URL` names, and drops it
afterwards. The URL's own database is only connected to while creating and
dropping them. Start the tests' throwaway server under its own project name,
so it never replaces the development database (it reads `TEST_DB_PASSWORD`
from `.env.hub`):

```sh
docker compose -p builder-e2e --env-file .env.hub --project-directory . -f deploy/compose.test.yml up -d --wait
```

`bun run test:e2e` reads `PG_TEST_URL` from `.env.hub` and needs it.
`bun run test` reads no env file, and without `PG_TEST_URL` it skips every
suite on Postgres (run-control, access, credentials, the project sessions and
delegation, the vault, the artifact store), so run the full
gate with it set:

```sh
bun --env-file=.env.hub run test
```

Run one end-to-end file the same way `test:e2e` runs the folder:

```sh
bun --env-file=.env.hub test test/e2e/project-values.test.ts
```

Tests are load-bearing only: invariants and end-to-end behavior through the
real API
([CONTRIBUTING.md](https://github.com/corbitsdev/corbits-builder/blob/main/CONTRIBUTING.md#rules-worth-knowing)).
[test/AGENTS.md](https://github.com/corbitsdev/corbits-builder/blob/main/test/AGENTS.md)
says how the end-to-end tests are built and how to add one.

The Settings browser tests build the web app and use the real hub with an
isolated test database. Install Chromium once, then run them with the same
`PG_TEST_URL` as the other end-to-end tests:

```sh
bunx playwright install chromium
bun --env-file=.env.hub test test/e2e/settings.test.ts
```

`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` can point to an existing Chromium
installation instead.

## Other scripts

| Script                       | What it does                                                                                                                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run start`              | Starts the hub alone, without the migrations or the UI dev server.                                                                                                                       |
| `bun run worker`             | Starts an external worker on `.env.hub`, for a hub run with `WORKER_MODE=external`.                                                                                                      |
| `bun run dev:hub`            | Starts the hub alone for the UI dev server on `UI_PORT` (from the shell; `bun run dev` also reads it from `.env.web`).                                                                   |
| `bun run dev:web`            | Starts the UI dev server alone.                                                                                                                                                          |
| `bun run dev:stop`           | Stops every Builder process on this machine (hubs, migrations, UI dev servers, what they spawned) and names whatever else holds a port `bun run dev` needs; `--dry-run` only lists them. |
| `bun run format`             | Formats the tree with bun fmt.                                                                                                                                                           |
| `bun run lint`               | oxlint, warnings are errors.                                                                                                                                                             |
| `bun run typecheck`          | Typechecks the hub, the client API and the UI.                                                                                                                                           |
| `bun run db:migrate`         | Applies the migrations.                                                                                                                                                                  |
| `bun run db:generate`        | Generates a migration from `apps/hub/src/db/schema.ts`.                                                                                                                                  |
| `bun run docker:up`          | Builds and starts Builder in Docker ([SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md)).                                                         |
| `bun run docker:up:workers`  | The same with the agents in worker containers built from the same image ([SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md#workers)).             |
| `bun run auth:bootstrap`     | Migrates and creates the `BOOTSTRAP_*` machine account and workspace.                                                                                                                    |
| `bun run auth:emulate`       | Starts a loopback Google sign-in emulator (`GOOGLE_EMULATE_URL` in `.env.hub.example`).                                                                                                  |
| `bun run dev:seed`           | Seeds dummy projects (`habit-tracker`, `field-service-dispatch`, `clinical-trial-intake`) at a chosen point in their work.                                                               |
| `bun run import:repo`        | Writes a directory, usually a git repository, as the project file **Import project** reads and names the Builder documents it lacks (`--help` lists the options).                        |
| `bun run pins:verify`        | Checks every dependency in Builder's manifests is pinned to an exact version.                                                                                                            |
| `bun run environment:verify` | Checks `.env.hub.example` and `.env.web.example` document every variable the environment schemas read.                                                                                   |
| `bun run boundaries`         | Checks the import rules between layers (`.dependency-cruiser.cjs`).                                                                                                                      |
| `bun run test`               | Unit and integration tests, plugins and lint rules included; the suites on Postgres run only with `PG_TEST_URL` set.                                                                     |
| `bun run test:e2e`           | End-to-end tests against the real hub on `PG_TEST_URL`'s server, reading `.env.hub`.                                                                                                     |

## Environment variables

Each process reads its environment once, at its entry point, through one ArkType
schema in its `environment.ts`. The hub's is `apps/hub/src/environment.ts` (the
server, the worker, `db:migrate` and `auth:bootstrap`), the UI dev server's is
`apps/web/environment.ts`, and the Google emulator's is
`scripts/environment.ts`. A process that finds anything wrong stops and lists
every variable to fix, never their values. A new variable goes in its schema and
in `.env.hub.example` or `.env.web.example`: as a set line when it is required,
and otherwise commented or set to a value that works locally. `bun run
environment:verify` fails until they agree. `bun run lint` refuses any other
`.env` read.

## Migrations

A change to the hub's schema ships as one migration. Builder's tables are in
the `public` schema; Core creates and migrates its own in the `core` schema
when the hub opens its node, and Builder never reads them with SQL. Edit
`apps/hub/src/db/schema.ts`, then run `bun run db:generate`. The migrator skips
any migration whose journal `when` is not later than the newest one a database
has applied, and `apps/hub/src/db/migrate.test.ts` fails when the journal is out
of order. So a branch that started before another migration merged must
regenerate its own with a later `when`. Never move a `when` that has merged:
databases keep the value they applied.

## Seeding dummy projects

`bun run dev:seed` fills a workspace tenant with up to three realistic dummy
projects. By default it uses the first workspace tenant in Postgres, or makes a
local development workspace if the database is empty. Each project has its
documents, design and code filed up to a chosen point (`idea`, `brief`,
`planning`, `design_options`, `designed`, `ready_to_build`, `shipped`). A
workspace with no saved reviewers also gets three demo reviewers:

```sh
bun run dev:seed                                                      # all 3 fixtures at their default points
bun run dev:seed -- --fixture=habit-tracker --stage=planning          # single fixture with planning docs approved
bun run dev:seed -- --fixture=field-service-dispatch --stage=planning --no-approve
bun run dev:seed -- --fixture=clinical-trial-intake --stage=design_options
bun run dev:seed -- --stage=ready_to_build --tenant=<workspaceTenantId>
```

## Where things live

- Product names and user-visible wording: `apps/hub/src/config/` and
  `apps/web/src/config.ts`; what a person reads of a plugin's action, in that
  action's `definition.ts`. The default name is **Builder**.
- Providers, models and profiles: `apps/hub/src/config/models.ts`; each model's
  limits: `apps/hub/src/inference/model-limits.ts`. Each role and the model
  setting it runs on: its plugin's `package.json`, and the coordinator's in
  `apps/hub/src/projects/coordinator-role.ts`.
- The plugin contract: `packages/plugin/src/index.ts`, and the tool contract
  in `packages/plugin/src/tools.ts`. The coordinator's tools:
  `apps/hub/src/worker/tools/coordinator.ts` over
  `packages/plugin-host/src/coordinator.ts`, with their wording in
  `packages/plugin-host/src/text.ts`.
- Database schema and migrations: `apps/hub/src/db/`.
- Composition: `apps/hub/src/hub-services.ts` (`createHubServices`) and
  `apps/hub/src/app.ts` (`createHubRuntime`); the hub's entry
  `apps/hub/src/server.ts`, the external worker's `apps/hub/src/worker.ts`,
  both on `apps/hub/src/lib/process.ts`.
- Hub routes: mounted in `apps/hub/src/http/routes.ts`; each project's routes in
  `apps/hub/src/projects/routes.ts` and `apps/hub/src/artifacts/routes.ts`, its
  checks' in `apps/hub/src/plugins/checks.ts`.
- The worker: `apps/hub/src/worker/` (directors, ports, host tools); runs as
  the hub reads and starts them: `apps/hub/src/runs/` and
  `packages/run-control`.
- The coordinator's prompt: `workflows/coordinator/src/prompt.ts`. A
  specialist's prompt and agent: its plugin folder.
- How the interface draws a plugin's screen:
  `apps/web/src/pages/workspace/screens/screens.ts` and `screen-question.tsx`.
- Core's own documentation: each package's `README.md` under
  `node_modules/@corbits-experimental/`, and the spec and guides in the Core
  repository.
