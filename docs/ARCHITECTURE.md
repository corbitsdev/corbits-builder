# Builder: architecture

How Builder is structured and why. What it does for a person is in
[PRODUCT.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/PRODUCT.md);
the concrete technology and layout are in
[IMPLEMENTATION.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/IMPLEMENTATION.md).

## Overview

Builder is a hub on top of an agent runtime, Corbits Core. Core records each
run as a log, decides runs in a worker, holds a question to a person as a gate
until it is answered, starts child runs and tells the parent when one ends, and
compacts long conversations. The hub adds what is specific to Builder:
projects, versioned documents, the plugins that say what work can be done, the
plan each project follows, credentials, the app repository and live preview,
preferences, and an API for the interface.

```
person -> interface -> client API -> hub -> Core node (runs, logs, gates, children)
                          ^           |  |        |
                          |           |  |        +-> worker: the coordinator and specialists,
           plugin screens +           |  |            their tools, one sandbox per workspace
                                      |  +-> plugins/ (specialists, plans, skill packs)
                                      +-> documents, plan, values, app repository, live app
```

A person talks to one agent, the coordinator. Everything the coordinator can
have done is a plugin in the `plugins/` folder. The coordinator decides which
plugin action serves what the person asked and what instruction it gets; the
hub carries that decision out. It checks the call, starts the specialist, holds
the call open on a screen the person answers, runs the checks, and holds a step
of the plan until what it waits for is true. The coordinator never does those
by hand, so they happen the same way whichever model runs it.

## Layers and what may import what

```mermaid
flowchart TD
  subgraph apps["L5 Apps"]
    hub["apps/hub"]
    web["apps/web"]
  end
  subgraph above["L4 Plugins and the coordinator"]
    plugins["plugins/*"]
    coord["workflows/coordinator"]
  end
  subgraph features["L3 Hub features and the plugin host"]
    hubfeatures["apps/hub/src/(feature)"]
    host["packages/plugin-host"]
  end
  subgraph seam["L2 Seam"]
    rc["run-control"]
    ar["agent-runtime"]
    wh["worker-host"]
    ip["inference-providers"]
    wt["workspace-tools"]
  end
  subgraph libs["L1 Builder libraries"]
    api["plugin, plugin-ui, schemas, client, plan"]
    lib["log, environment, artifact-store, credential-vault, app-repository"]
    shared["app-checks, publish-contract, ssh-publish"]
  end
  subgraph core["L0 Corbits Core"]
    corbits["@corbits-experimental/core*"]
  end

  hub --> hubfeatures
  hub --> wh
  hub --> coord
  web --> api
  hubfeatures --> rc
  hubfeatures --> host
  hubfeatures --> lib
  host --> api
  plugins --> api
  plugins --> shared
  coord --> api
  rc --> corbits
  ar --> corbits
  wh --> ar
  wh --> ip
  wh --> corbits
  ip --> corbits
  wt --> corbits
  shared --> api
```

A layer imports only layers below it, so nothing points back up. That is why a
plugin can be added, renamed or removed without touching the hub, the web app
or any other plugin, why the hub can change how runs work without touching a
plugin, and why imports cannot form a cycle. `bun run boundaries`
(dependency-cruiser) checks these rules and rejects circular imports, type-only
ones included, on every pull request:

- Only the five seam packages import `@corbits-experimental/core*`. What they export to the
  rest of Builder is Builder's own types.
- Hub feature code knows runs only as `RunControl`. Only
  `apps/hub/src/worker/` imports the worker-side seam packages (`agent-runtime`,
  `worker-host`, `inference-providers`, `workspace-tools`) by value; other hub
  code may import their types. The sandbox process's entry,
  `apps/hub/src/builds/posix-child.ts`, imports `workspace-tools`.
- `run-control` and the worker-side seam packages never import each other, and
  no seam package imports an app, a plugin, the plugin host, drizzle or Hono.
- The plugin API, the UI kit, the plugin host, the schemas, the client, the
  plugins and the coordinator import no seam package.
- A plugin never imports the hub, the web app, the plugin host or another
  plugin; nothing in `apps/`, `packages/` or `workflows/coordinator` imports a
  plugin.
- `packages/schemas` imports only other schemas, and `packages/plan` only
  `packages/schemas`.
- `packages/plugin-ui` imports no plugin-domain schemas (it may only import
  core host schemas).

## The hub

The hub is the server and the system of record. It:

- signs people in and holds tenancy: an install has workspaces, and each
  project is its own tenant under its workspace, holding the project's
  members, documents, approvals and runs;
- creates projects and starts each project's coordinator run with the first
  message;
- loads the plugins folder once at start, and refuses to start if any
  manifest or action folder is wrong;
- stores documents and their versions, the project's values and plan, its
  credentials, and the records of its checks and of the runs the coordinator
  started;
- runs the Core node in its process and, unless it leaves that to separate
  worker processes, the worker that runs every agent;
- provides the tools agents call, as functions of its own services;
- hosts each project's app repository and runs its live preview;
- answers the interface's API and streams run progress to it, merging each
  run's events with the model's live output.

A run is not a principal. What a run's tool may do in its project is decided by
the hub service it calls, from what the run's role declares and the action the
run was started for. What a person may do is decided by the hub's access rules
over their roles, and every call the hub makes to Core carries an actor scoped
to the tenant the request resolved.

Live model output is fanned out in the hub's memory, so one hub process serves
it. External workers post their output to that hub.

## How a request becomes work

### The coordinator's tools

The coordinator has a small fixed set of tools, and adding a plugin adds none.
The coordinator finds a new capability by searching, so its prompt stays the
same size however many plugins are installed.

- `discover` finds what can be done. With a query, in the person's words, it
  lists the plugins that match, each action on a line saying whether it can
  start now or what it needs first, then the project's values with what each
  holds now and a line on the plan. With a group it lists that group. With a
  plugin, or a plugin and an action, it gives that action's full guidance and
  the input it takes.
- `execute` acts. It starts a specialist's action, runs a check, or opens a
  screen for the person, by the plugin's handle and the action's name.
- `plan` keeps the project's plan. It is the only way a plan is set.
- `runs` lists the runs the coordinator started or stops one.
- `question` asks the person something in words: up to a handful of questions,
  each with options, and their answers come back as the call's result. The
  question is a gate the person answers through the hub. A choice that a
  plugin has a screen for is opened with `execute`, never asked this way.
- `read_artifact` lists and reads the project's documents; the coordinator
  files none itself. `read_file` reads back a tool result that was cut short.

With `PLUGIN_HINT` set to `triggers` or `fields` (it is `off` unless set), the
hub also reads each message the person sends and, when its words match a
screen's `when`, appends a short note naming that screen and how to open it.
The note is marked as Builder's and stripped from what the person sees.
Without it, a model will often invent a list of fonts instead of looking for
the font picker.

### Plugins

A plugin is a folder under `plugins/` whose `package.json` has a `builder`
block. The hub and the interface find plugins by reading that folder, so adding
one registers nothing anywhere else, and the host's code names no plugin. A
plugin builds only on the plugin API (`@corbits-builder/plugin`), the plugin UI
kit (`@corbits-builder/plugin-ui`), the shared schemas and shared packages such
as `@corbits-builder/app-checks`. The hub loads, searches, checks and starts
plugins through `@corbits-builder/plugin-host`, which no plugin imports.

A plugin is one of three kinds, by its `runs`:

- A specialist (`runs: "specialist"`) is work the coordinator composes into a
  plan, such as the writer, the designer or the coder. It declares its
  actions, and may declare the roles its runs play, the model settings and
  output budgets those roles name, the agents the host builds from a prompt
  and the starters that write their assignments, starters a first build
  can begin from (`appStarters`), a design workspace with its themes and looks
  (`design`), workspace settings (`toggleable` or `pluginSettings` via
  `defineSettings`, read through `ProjectRead.setting(key)`), the facts its
  work is about in plain words, and project values.
- A ready-made plan (`runs: "plan"`) names actions of other plugins in order,
  with guidance for the coordinator and, for each step, whether the person may
  decline it and which approval it waits for. It has no agent.
- A skill pack (`runs: "skills"`) is guidance a specialist reads, such as how
  to lay out a Rust project. It names the specialist it `extends`, or another
  pack it narrows, so a framework's pack can sit inside a web app pack. The
  coordinator never sees packs.

Every plugin has a `handle`, the short name the coordinator uses, with
`groups`, `when` and `unless`, and optionally `examples` of how a person would
ask for it. Several installed plugins may share a handle, as the two
`build-web-app` plans do; a project uses the one its `plugins.<handle>` value
selects, else the one marked `default`. Exactly one must be.

### Actions

An action is a folder, `src/<action>/`, holding a `definition.ts` whose default
export says what goes in and how the coordinator fills it: its summary, when to
use it and when not, and each input field in words. The manifest entry under
`actions` holds only what the folder cannot say. The kind is read from the
folder, not written down:

- With a `view.tsx`, the action is a screen, shown to the person. Its
  definition is a `defineScreen`, which may also validate and prepare the
  input, say which project values the answer saves (`writes`), which
  preferences it sets (`prefers`) and what it approves (`approves`). A
  `data.json` beside it is data the screen ships.
- With ready-made proofs (`all` or `any`) in the manifest, or a `defineCheck`
  definition, the action is a check.
- Otherwise it starts work: a `defineWorkflow` definition, and a manifest entry
  naming the agent it starts, the facts
  it `requires` and `returns`, the values it `reads` and `writes`, the screens
  that can show what it made (`presents`), and the checks it must pass before
  it counts as finished (`done`).

An action's guidance and its refusals come from the same field descriptions,
so what the coordinator is told before a call cannot disagree with what it is
told after a wrong one.

### What execute does

`execute` checks a call in a fixed order and stops at the first thing wrong.
Every refusal starts nothing, says why in words the model can act on, and says
what to do next.

1. The call's own fields. A wrong one is named, with everything `execute`
   takes.
2. The plugin. One that is not installed is refused with every action
   `execute` can start. A ready-made plan is refused with the `plan` call that
   takes it up.
3. The action. One the plugin does not have is refused with the plugin's
   actions and what each is for.
4. A screen goes no further here: the call is held open on it (see Screens
   below).
5. The input, against the action's schema. The refusal names every wrong field
   at once, each with its problem and its choices or the rule it must meet,
   lists the fields that were fine, and asks for the same call with those
   fields corrected, so the model is never refused again for the next one.
6. The plan. A step the person declined, or asked to be consulted on and has
   not given the go-ahead, is refused and the coordinator is told to carry on
   with the rest of the plan.
7. What the action needs. Its own `requires` lists alternatives, each a set of
   facts that together let it start, and a fact may be negated (`!app_exists`)
   or name an input field (`filed:{kind}`). The plan step it would do may also
   be waiting for the person's approval. When something is missing the refusal
   names each fact in plain words and which installed actions make it true.

If the call passes, a check runs and returns its record, and a workflow action
goes to its starter. The starter writes the run's assignment from the project
as it stands, and the hub adds the values the action reads and the ones its run
may save. A starter can refuse too, in its own words. Only one coder works on a
project's code at a time, because the project has one app repository. A
designer refuses a concept with no theme, or a call with nothing saying what to
design. `execute` returns at once with the run ids, the screens that can
present the result and any advice from the plan. Each run starts as a child of
the coordinator's run; when it ends, Core hands its end to the coordinator, and
the hub's note names the run, its outcome and the screens that can present its
work.

The run is recorded against the action and, when `execute` could tell, the plan
step it does. That record lists the run among the coordinator's runs, lets the
coordinator stop it, ties it to its plan step, and limits which project values
it may save.

### Screens

A screen holds the coordinator's call open until the person answers, with no
time limit, and the person's answer is the call's result. `execute`'s guard
holds the call on a gate before it runs; the gate is in the run's log, so the
screen survives a reload and a hub restart.

When `execute` names a screen, the hub reads the values the screen declares,
validates the input against the screen's schema and its own `validate`, and
checks what the screen `requires`. If anything is wrong, the call is refused
before anything is shown. Otherwise the interface reads the open question from
the run's gates, finds the plugin's view by package and action, and draws it in the
conversation or, for a screen placed on the page, over the whole room with the
prompt box still in reach. A view receives everything as props and never
touches the run or the network itself.

Every answer lands on one hub route, `POST .../projects/:projectId/answers`.
The hub first claims the question, so a second answer is refused before it
saves anything. It checks a screen's output against the screen's schema, saves
the project values the screen writes where they changed, records what the
answer approves for the exact version that was shown, and sets the preferences
the screen sets, such as handing approvals to Builder. An answer finishes the
screen's plan step unless the screen's `settles` returns false, and declines
the step when `declines` returns true. While a question screen is open,
`ScreenHost` also passes `act` so the view can run its plugin's `defineTask`
actions mid-screen to update declared project values without closing the
question. Then the hub answers the gate as the person. Only the answers and
approvals routes answer gates, and no tool can, so an agent can never answer for
the person.

Whatever is on screen, the person can type a sentence instead. That closes the
screen, and the call returns `{ reply }` with their words.

A screen whose answer is "accept this, or send it back with feedback" declares
that once, as its definition's `decision`, and the interface draws every
control that answers it. With nothing pending and nothing typed, accept is the
action; otherwise the prompt box's own Send sends the feedback, with the count
beside it, and accepting becomes "… anyway" behind a confirmation that names
what it would discard. The designer's mockup review sends a typed note and its
pinned comments back as one output; the writer's document approval takes what
the person types as their answer in their own words.

In one case `execute` opens a screen unasked. When the only thing holding a
workflow action back is its plan step's wait for the person's approval, and
exactly one installed screen gives that approval, `execute` shows that screen
and starts the action once the person answers. If they write back
instead, nothing starts. When a plan step belongs to a plugin turned off in
Settings, the host opens the single screen marked `heldBack: true` instead;
the coordinator cannot open that screen directly.

### Facts and values

A fact is something true of the project that Builder works out from what it
stores; nothing records a fact directly. The hub's own facts are each planning
document filed (`filed:product_requirements`), each approved
(`approved:build_plan`), a design option filed, the design chosen at its
current version (`design_chosen`), and the project having code (`app_exists`).
A check adds the facts it `returns` while its latest record is a pass or the
person's skip and nothing it read has changed since. When the person leaves
approvals to Builder, every filed planning document counts as approved. A
plugin describes the facts its work is about in plain words, and those words
are what refusals and `discover` say.

A project value is a named piece of project data that a plugin declares, such
as `brand.guidelines` or `look.font-primary`, with what it holds in a line and
its type: text (optionally with a pattern), JSON, a link or an attached file.
A value is declared once, so its words and type never disagree, and any action
may read it. The hub supplies the values an action reads: a screen gets them as
props, and a run gets them as a labeled block in its assignment, so the
coordinator never has to find or pass what the project already stores. A person
saves a value by answering a screen, or by pressing a button on a screen a
plugin shows on its own, which runs one of that plugin's tasks. For example,
the Publish tab clears `publish.keep` and `publish.holding`, and with them a
`publish.release` the person says is gone. A run saves only the values its
action lists under `writes`, with `report_values`, and the hub checks the name
and the type. A value that names a style token, as the designer's fonts and
colors do, lives in the filed design's `styles.css` once there is a design,
and in the project's own store before that.

### The plan

The plan is a list of steps saved on the project, each a plugin action with its
input, and each optionally inside a group. The coordinator writes it with
`plan`: from a ready-made plan, which `add` copies on as one group and which the
project then follows; from steps it writes itself, which is the normal case for
anything that is not a web app; or both. The person follows the work on the
plan, and it is still there after a long conversation is compacted or the
coordinator is replaced.

Each step carries its own gate: the approval it waits for (`approval`, naming
the documents or the design, and `when`), an optional earlier step of the same
plan that must finish first (`after`), and the facts it suggests having
first (`requires`). A required approval waits for the person's own answer even
when they left approvals to Builder; an optional one waits only while they
decide approvals themselves. What else a step requires is advice: `execute`
starts the action anyway and its result says what the plan suggested and why.
An action's own requirements always hold. Nothing tracks a position in the
plan, so removing a step removes its gate.

Only the steps and the person's marks on them are stored: declined, asked to
be consulted first, given the go-ahead, answered, cancelled. Where each step
stands is worked out every time the plan is read, from the project's facts, its
checks' latest records, the coordinator's runs and the screens still open, so
the plan cannot say a step is done when the records say otherwise:

- cancelled or declined by the person, it is cancelled or skipped;
- a screen step the person answered is done, and an optional screen step is
  skipped once they leave decisions to Builder;
- a check step follows its latest record that is still current;
- a step whose run is at work is running, or needs the person while that run
  waits on an approval only they can give;
- a step whose run ended blocked is waiting for its cause to be dealt with,
  and one whose run ended without making what the step returns true has failed;
- a step whose own run completed and whose returned facts hold is done;
- a step set to ask first, with nothing else missing, needs the person;
- a step whose requirements or required approval do not hold is waiting, with
  each missing fact and what makes it true;
- anything else has not started.

A step is finished once it is done, skipped or cancelled. A group is finished
once every step in it is finished, apart from optional steps nobody started. A
finished group reads done, or cancelled when the person cancelled any step in
it; an unfinished one takes its state from its steps. The shapes are defined
once, in `@corbits-builder/schemas/plan`, and the rules once, in
`@corbits-builder/plan`. The hub's plan read marks every step and group
`finished`, and the coordinator, the plugins and the interface read that mark.

From the plan in the interface, the person declines and restores optional
steps, sets "ask me first" and gives the go-ahead. Each goes to the hub, which
tells the coordinator in a note.

### How a specialist's finish is checked

A specialist's reply is held until its work is done. A role that files
documents waits for a filed document. An action that lists `done` checks waits
for the hub to run them on the work as saved; the coder's `builds` check runs
the commands the project's `stack.checks` value lists. A held reply is
answered in the same conversation with what is missing and the evidence of any
failed check, and the agent carries on. After three held replies the run ends
as not finished, with its last reply as the reason, and the coordinator hears
of it as a note. A reply after a Builder tool refused the agent's access is
never held.

A specialist that cannot go on can report that it is blocked, with its reason
and what it tried. Its next reply ends the run as blocked, and the
coordinator's note leads with the block. Three tool results in a row that fail
the same way get one note telling the agent to change course; six end the run
as blocked by Builder.

When a finished run's action `presents` screens, Builder's note after the
specialist's report names the screens that can show the work and when each
fits, so the coordinator opens the right one with the newest version filled in.

### Checks

A check proves one thing about the project as saved and records whether it
holds, with evidence. Builder ships ready-made proofs a plugin uses by name
with no code: a file exists, a file contains some text or a JSON key holds a
value, a document is filed or approved, a design is chosen, a value is set or
equals something, and commands pass against the saved app. They combine with
`all`, `any` and `not`, and a check can instead run its own code over a
read-only view of the project. A check reads only what the project stores and
contacts nothing outside it, so no check can say that an address answers. A
check runs once, keeps trying for a set time, or waits on the person, who can
fix what it names and run it again, or skip it unless the check says
`"skip": "never"`. A skip is recorded as theirs and never as a pass. Each
record names what the check read at the version it read, so a pass stops
counting as soon as any of it changes. The hub can also rerun a check on its
own after a saved change; a plugin's manifest says when
([DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md#one-action)).

## Specialists and roles

A specialist's role is declared once, in its plugin's manifest under `roles`:
its label, the model setting and output budget it runs on, the hub tools its
agent gets, its one-run-at-a-time slot, its status wording, the preferences its
assignment carries, and what it does (writes code, drafts the design, files
documents). The hub and the interface read roles only from there and tell a
run's role from the director it was started for
(`specialist/<plugin>/<agent>`), never from a label. The coordinator is the one role no
plugin declares; the hub declares it.

The specialists installed today:

- The writer (`plugins/writer`) writes one document per run: product
  requirements, a build plan, or any other kind the task names. Its second
  role, the reviewer, gives the coordinator a second opinion on a filed
  document as advice. Its `approve` screen puts filed documents in front of the
  person.
- The designer (`plugins/designer`) makes one clickable HTML and CSS mockup
  per run, for one design concept, in the design the person chose, one of five
  themes or a theme it creates. Its screens choose the look on one fixed sample
  page drawn in each design, decide the layout, review a mockup, choose between concepts, and pick fonts
  and colors.
- The coder (`plugins/coder`) builds the project's code once, then makes each
  later change, whatever kind of thing the project is. A first build may start
  from a starter the plugin declares, a web app or a bare TypeScript project,
  or from an empty workspace in the stack the build plan names.
- The presenter (`plugins/presenter`) builds a slide deck and approval package
  for one audience.
- The worker (`plugins/worker`) does any task no other specialist fits:
  research on the web, a question about the project or its code, or a document
  that needs outside facts.
- The analyst (`plugins/analyst`) works out numbers and files them as a
  document.
- The project plugin (`plugins/project`) has two screens and no agent: one
  hands the person's approvals to Builder or takes them back, and one shows
  what they must set up outside Builder.
- The publish plugin (`plugins/publish`) has no agent. Its Publish tab shows
  where the app is published, and three screens ask in the conversation: where
  to publish when more than one place is installed, the person's go-ahead
  before each publish, and the go-ahead before the app is taken down. It
  declares the values every target shares (`publish.release`, `publish.plan`,
  `publish.keep`, `publish.holding`, `publish.take-down`).
- The server plugin (`plugins/server`) publishes the app over SSH to a Debian
  or Ubuntu server the person rents, at the server's own address. Its screen
  gives them the key to hand their hosting provider and saves the server's
  address; its checks say whether the app says how it runs in production,
  whether the saved version is the one published, and whether the person
  agreed to take it down. Its `remove` action takes the app down with its own
  agent, which cannot publish.
- The Cloudflare plugin (`plugins/cloudflare`) publishes the app to Cloudflare
  Workers at its own workers.dev address, either in the person's own
  Cloudflare account through a token they save, or in a temporary account: they
  accept Cloudflare's terms for it and have an hour to keep the app. Its checks
  say whether the app is made to run on Workers, whether the saved version is
  the one published, and whether the person agreed to take it down. Its `remove`
  action takes the app down with the person's own key; it cannot reach an app
  in a temporary account, and says so.
- The DigitalOcean plugin (`plugins/digitalocean`) makes a server for the app
  in the person's own DigitalOcean account and publishes the app to it over
  SSH, at the server's own address. Its screen has them choose the server's
  size and place, each size with its monthly price, and sign in at
  DigitalOcean, where they pick the team that pays. Making the server
  (`create`), publishing to it (`publish`) and deleting it with everything on
  it (`remove`) are three actions, each with its own agent. Its checks say
  whether the app says how it runs in production, whether the saved version is
  the one published, and whether the person agreed to take it down.

The ready-made plans installed today:

- `build-web-app` (`plugins/build-web-app`): requirements the person approves,
  a design they choose, a build plan, then the build.
  `plugins/build-web-app-express` shares its handle; it makes one design
  instead of offering to compare looks, and nothing in it waits on the person.
  The first is the default.
- `add-feature` (`plugins/add-feature`): revised requirements and a build plan
  the person approves, then the change to an existing app.
- `publish-to-server` (`plugins/server-publish`): checks the app says how it
  runs in production, asks the person's go-ahead, publishes it to their server
  and checks the saved version is the one published. It takes the app down
  with `server remove`.
- `publish-to-cloudflare` (`plugins/cloudflare-publish`): checks the app is
  made to run on Cloudflare Workers, asks the person's go-ahead, publishes it
  to Cloudflare and checks the saved version is the one published. It takes
  the app down with `cloudflare remove`.
- `publish-to-digitalocean` (`plugins/digitalocean-publish`): checks the app
  says how it runs in production, has the person choose a server and sign in
  at DigitalOcean, asks their go-ahead, makes the server, publishes the app to
  it and checks the saved version is the one published. It takes the app down
  with `digitalocean remove`, which deletes the server.

The skill packs installed today, each for the coder or a pack it narrows:
`web-app-skills`, narrowed by `react-router-skills` and `sveltekit-skills`;
`web-app-starter-skills` for the `web-app` starter; `rust-skills`;
`desktop-app-skills`; `chat-bot-skills`; and `publish-skills`, narrowed by
`serverless-skills`, itself narrowed by `workers-skills`.

Every specialist run is a child of the coordinator's run, takes exactly one
assignment and ends; only the coordinator keeps its agent and takes each later message as
another turn. A later design pass or code change is a fresh run that starts
from what the earlier one left. Anything tied to a run ends with it: a
person's "always allow" for package installs covers one build or one change,
and the next asks again.

Only the coordinator talks to the person. Specialists put questions in their
reply to it, and it settles them with a stated assumption unless the answer
changes what gets built, in which case it asks.

## Publishing

Publishing puts the saved app where people can open it. Every target is a
plugin in the `publish` group, so the host names none. When the person presses
Publish in the Publish tab, or asks in their own words, the coordinator finds
the ready-made plans in the group, opens `publish choose` when more than one is
installed, and follows the chosen plan: the target's `ready` check, `publish
confirm` for the go-ahead, then the target's `publish` action. That action
pauses on its key screen while a key its agent's tools use is missing
([DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md#the-folder-and-the-manifest)).
The target's tools do the work in fixed steps and record `publish.release`. Its
`live` check turns that record into the fact that ends the plan,
`published:<target>`, which lapses when a newer version is saved. The Publish
tab works out its state from these records alone.

`publish choose` lists each plan by its package's `description`: what the
person gets, what it costs and who bills. `publish confirm` shows, before the
app first goes out by a plan, the plan's `firstRun`: where it goes and the
one thing to know first, such as an address that is not secure (https) yet. For
changes it says only that the address people open will show the version saved
last. A publish that cannot update the release recorded, because it goes to
another target or one that cannot update it yet, shows `firstRun` and says
the app gets a new address while the earlier one keeps the earlier version.

The confirm saves the go-ahead as `publish.go-ahead`, `{ plan, at }`, dated by
the hub. The `publish agreed` check, which cannot be skipped, returns
`agreed:publish` from that answer until a release is recorded after it,
`publish.plan` names another plan, or the take-down screen clears it. The
values an answer saves cannot include the saved app's version, so the release
recorded after the go-ahead is what shows that the publish it allowed went out.
Each plan's guidance runs `publish agreed` before opening the confirm, and
carries on under it through an attempt that fails, is blocked or needs another
step first. The check guides the coordinator and gates nothing: no target's
`publish` action requires `agreed:publish`. A go-ahead that cannot name the
version the person agreed to tells the coordinator not to ask again; it is not
a gate.

Taking the app down works the same way. The person presses Take it down in the
Publish tab, or asks in their own words, and the coordinator opens `publish
take-down` with the plan whose target `publish.holding` or `publish.release`
names. The screen shows, in the take-down action's own words (its definition's
`says.removes`), what goes and what becomes of what people entered, with the
address people open and, for something held, where it is and what it costs.
"Take it down" saves `publish.take-down` as `{ target, release?, holding? }`,
with the `at` of the release and the `since` of the holding the person was
shown, and clears `publish.go-ahead`, so a later publish asks again; "Keep it"
saves it as null, and so does the go-ahead to publish again on the confirm
screen, so a later take-down asks again. The coordinator then runs the target's
`removable` check and starts the plan's `takeDown` action, which the hub
refuses until that check's fact holds. The take-down's agent holds only tools
that take the app down and look, never one that publishes, and the publish
agent holds none that takes it down. A republish, or a take-down that cleared
what the person was shown, changes what the check read, so an old go-ahead
never takes down a later release; a take-down that failed can be tried again
on the same one.

Cloudflare's account screen has a take-down mode. When the person's go-ahead
to take down stands for Cloudflare, the screen asks only for a token for the
account the app is in. For an app in a temporary account whose keep link is
still recorded, it also says when Cloudflare removes the app on its own, or
that it did. `cloudflare remove` pauses on that screen while no token is saved,
unless `cloudflare.terms` is set, so the screen usually comes first. When it
runs without a token it answers `needs_own_account`; an app Cloudflare already
removed is cleared by the person from the Publish tab.

Publishing has three tiers: core, archetype and target. The core is the publish
plugin (`plugins/publish`), the publish contract (`packages/publish-contract`)
and the shared code in `packages/plugin` (`run-hub.ts`, `tools.ts`). An
archetype is a form of hosting, such as a machine reached over SSH or a
serverless host. Code that an archetype's targets share goes in a package.
`packages/ssh-publish` holds the SSH release: the scripts that ready a Debian
or Ubuntu machine, release, report and take the app down, the tools' failure
codes, and `sshReleaseTools`, the publish tools a target names in its own
words. Each of its functions takes the target's handle and credential.

A release is recorded once the server has switched to it. So an app that
cannot be reached from outside is still recorded and can be taken down, and the
tool answers `unreachable_from_outside`. The release script names each release
from a digest of the app's files and production settings. When the server
already runs that release and answers, it changes nothing and the release is
recorded without a new build. Just before a release, the archetype writes a
publish folder into the app (see `writesToFolder` below). Its `publish.sh` runs
the same server scripts over the person's own SSH, so a copy of the app can
publish itself. The archetype's guidance for the coder stays in the
`publish-skills` packs, which say how to make an app ready for it.

Each target is a specialist with its own plan, handle, facts, credential and
words. `plugins/server` ("a server you
rent yourself") and `plugins/digitalocean` ("a server Builder makes for you")
are the two targets of the SSH archetype; `plugins/cloudflare` is a serverless
one, and it too saves a publish folder before it builds, whose `publish.sh`
publishes the app with Cloudflare's own `wrangler`.

A new target implements this contract:

- It lists `publish` in its groups, and its ready-made plan ends on
  `published:<target>`, using `publishedCheck` for its `live` check.
- Its own tool writes `publish.release` and, for an app the person must still
  keep, `publish.keep`, with `replaceable: false` on a release the next publish
  cannot update.
- Its tools are `fixedTools` that reach the hub through `runHub` and answer
  with fixed codes and a few typed fields, never the target's own output.
- A target whose `publish` action declares `writesToFolder: publish/<handle>`
  gets the publish folder (`server`, `digitalocean` and `cloudflare` all do).
  The folder sits two levels below the app's root, which `publish.sh` relies
  on.
- Its account key is an http credential, which may declare `signIn` so the
  person signs in at the provider instead of pasting it. A machine key the hub
  makes for it is an ssh credential that says `provisioned: true` and has no
  form; the actions that make it list it in `provisions`.
- For as long as something it made costs money, such as a rented server, its
  own tool records `publish.holding` (`target`, `place`, `since`, and `costs`
  as the person reads it), and it clears that only once the provider confirms
  the thing is gone.
- Its plan declares `takeDown`, the workflow action that takes down what it
  published or holds. That action starts on no input (each field has a
  default), so nothing the coordinator writes widens what the person agreed
  to. Its definition's `says.removes` says what goes and whether what people
  entered is destroyed or kept, and the take-down screen shows that. The
  action runs its own agent, whose tools only take down and look, and it
  requires the fact of a check built with `removableCheck` (`"rerun": "value"`,
  `"skip": "never"`). That check passes only while `publish.take-down` names
  this target and each release and holding recorded now is the one the person
  was shown, so a go-ahead for an earlier release never takes down a later
  one, even while the machine it is on is still held. The person cannot skip
  the check: a skipped check's fact counts, and only their answer on the
  take-down screen may make this one true. `recordedFor` in
  `@corbits-builder/publish-contract` decides which release and holding a
  take-down covers, and `takeDownStands` whether the go-ahead still stands for
  them; the check, the screens, the target's own tools and the Publish tab all
  read them through those. Before it acts, each target's take-down tool checks
  the go-ahead again through `takeDownAgreed` and answers `not_agreed` if it no
  longer stands, so "Keep it" pressed after the coordinator started the removal
  is seen.

The Publish tab is the publish plugin's own screen, `publish published`, which
the room shows as a tab of the project view, with where publishing stands
beside the plan. The hub works out its state each time the room reads the
plan, from the project's records alone, never from what the page remembers or
an agent wrote. The rows that decide it are in the comment on `publishState`
in `plugins/publish/src/published/state.ts`, and the first row that matches
wins. Its buttons run the plugin's tasks. Publish, Publish changes, Carry on
publishing, Try again and Take it down run `publish ask`, which records the
press in `publish.asked`, dated by the hub, and tells the coordinator what the
person asked for. A go-ahead on `publish confirm` or `publish take-down` records
it too, and "Keep it" there withdraws it.

A publish or a take-down is a chain of hand-offs (a press, the coordinator's
turn, a screen, an answer, a check, a run, its report), and between links
nothing may be at work and nothing asked. So a press shows the work under way
until a publishing run starts after it or a turn of the coordinator ends after
it. The project is busy while anything is at work on it, and for 20 seconds
after work last moved on: a run of any plugin on it ended, or the person asked.
That window and the keep link's deadline are the only rules read from the
clock, which is the hub's. The screen says when the clock alone next changes
it, so the room reads it again then. Once the window passes with nothing at
work, the tab reads what the records say.

The release is behind once the saved app is a newer version than the one it
records and no publishing run has started since it went out. Saving a newer
version is not a publish under way. A release recorded for its target makes its
`live` check pass, so the plan reaches its end with no step left to the
coordinator. A release to another target, or a take-down that clears it, drops
the fact with no failed step, since an app published elsewhere or taken down on
purpose has not failed. A check never run has read nothing, so the coordinator
still runs the first publish's `live` step. Once the check has a record, it
re-runs on its own
([DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md#one-action)).

While `publish.keep` is set, the way to keep the app shows over whichever state
applies. The keep link works like a password, so the room never saves a shown
screen's state in the browser. While `publish.holding` is set, every state
shows one more line, a fact beside the state's own rather than a notice:
"Hosted on DigitalOcean · $6 a month" under the address and its date once
published, or "Hosting on DigitalOcean since" its date before, with "billed
there" for a target that does not say its price. Its menu holds "I already
removed it from DigitalOcean…" for hosting the person removed themselves, which
asks a second time in the menu, then runs `publish gone`, which clears the
holding and any release its target recorded.

The tab offers a quiet "Take it down", apart from its main button, while a
release or a holding is recorded and a publish plan's `takeDown` names its
target (a holding's target wins over a release's). It is not offered while
work is under way, while a question is open, or after a failed take-down,
whose own "Try again" asks for the take-down again. Its menu holds "I already
removed it myself…" for an app the person removed where it went, such as by
cancelling the server, which no take-down can reach. It asks a second time in
the menu, then clears the release and the go-ahead to take down. Nor is it
offered while a keep link is recorded and nothing is held, since no take-down
can reach an app the person has not kept yet. The person decides on the
question the button leads to.

The hub makes and saves the key for a person's server (below). A Cloudflare
token is saved in the hub's credential vault like any plugin key. A temporary Cloudflare
account's token lives in the tool's memory for the one release that made the
account.
The keep link is `publish.keep`, a private value: only someone who manages the
project reads it, and no model does.

### Hub-made server keys

The hub makes every server key (`apps/hub/src/credentials/`), both for a
person connecting their own server and for a target that rents a server for
them, so no browser ever holds a private key. For each server it makes an
Ed25519 pair and an unguessable label and stores them in `server_key`, one
row per project and credential name, with the private half sealed under the
credential cipher and the issuer recorded: `person`, or `plugin:<handle>` for
the plugin whose run asked. A live run of an action that provisions the
credential may ask for the public half and label, ask the hub to bind the key
to a server by its public IP address and the fingerprint of the host key it
must present, and ask it to revoke the key its plugin made. The hub binds only
after it has signed in with the key to that address, pinned to that host key.
It then saves the key as the plugin's `ssh` credential in the project, the same
rows a person's form would save, and drops its own copy of the private half, so
the credential is the only place the key lives. A run never gets the private
half. The hub never binds to a host name or, outside development, to a private
address or a port other than 22, and never replaces or revokes a key that a
person or another plugin made.

A person connects their own server through the same module, on their session
and only with the roles that may save a credential in the project.
They get a key, the same one until it is connected or they ask for a new one,
and name the server by the address or host name their provider shows. The hub
takes the host key the server presents on first contact, since the person typed
the address, and proves the key signs in before it saves anything, so a key
the person has not yet added at their provider is refused in words that say
so. Their key replaces whatever key the project held under that name; the
earlier one stays saved and working until the new one connects. The form opens
on a read that never makes a key: the connected server and its key's public
half, or else the key waiting to be connected. When a new key waits and the
old server is still connected, the connected server and its public half are
read from the credential, since the new key's row says nothing of it. A
`provisioned` credential is never a person's, so their routes answer
`server_key_unknown` for its name. A key revoked in Settings leaves its row
behind as lost, and the person's next request for a key replaces it.

A rented server first presents a host key that the run made and handed to the
provider in the server's user-data, where it stays readable on the machine.
Pinning to it keeps out a server that is not the one rented, but not someone
who can read the machine and stands on the network path to it. The hub does not
rotate the host key after binding, because a failure between restarting the
server's SSH and saving the new fingerprint would lock Builder out of a server
the person pays for.

### Signing in at a provider

A target whose account key declares `signIn` lets the person sign in at the
provider instead of pasting the key (`apps/hub/src/credentials/sign-ins.ts`).
The hub registers itself once at the provider as a public client, per public
address and credential name, and keeps the client id in `sign_in_client`.
A sign-in starts only in a project's tenant, never a workspace's, so a token
that can spend money is held for one project. The hub makes the PKCE pair and
state and answers with the provider's authorize address, which the person opens
in a new tab. The provider sends that tab back to `/api/oauth/callback` below
`HUB_PUBLIC_URL`. The hub exchanges the code only when that request carries the
Builder session of the person who started the sign-in; in any other browser the
sign-in fails and nothing is exchanged. Otherwise someone could start a sign-in
in their own project, send the provider's address to another person, and
receive that person's account. The token is saved in the vault as the
project's `plugin.<name>` credential, kind `oauth`, for the declared origin,
under the same name a pasted key takes. It keeps its id when the person
signs in again, and it replaces a pasted key of that name. Its metadata holds
strings only: the provider key the refresher matches and, where the manifest's
`account` says the token answer names them, the account and its id; never an
email.

Every address a code, a token or the person is sent to comes from the
installed manifest. The hub's one refresher (`credentials/refresher.ts`), which
also renews model logins, renews a signed-in credential with the manifest's
token address and the hub's own client id. It never reads them from the
credential row, whose metadata anyone who may manage the credential can change.
It renews no row that names a provider the hub did not register, nor a sign-in
whose credential's name is not the provider it names. A run's tool resolves
the credential again on every call, so a running run uses the renewed token on
its next call. A tool that uses `signedInHttpJson` retries a 401 while a
renewal may be under way
([DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md#the-folder-and-the-manifest)).
When the provider refuses to renew a token, the credential is marked `error`,
which the plugin's screen and Settings show as signed out. Disconnecting
revokes the refresh token and then the access token at the provider's `revoke`
address, each in its own form request with the access token as a bearer token,
then revokes the credential here. When the provider does not confirm, the
credential is still revoked here and the person is told the provider may still
hold the grant.

### A server Builder makes: DigitalOcean

`plugins/digitalocean` is the SSH archetype's second target. `plugins/server`
publishes to a server the person rented and connected; this plugin rents the
server for them in their own DigitalOcean account, so it adds four things
renting needs: a sign-in at DigitalOcean (its `digitalocean` credential
declares `signIn`), a key the hub makes instead of one the person saves
(`digitalocean-server`, `provisioned`), something that costs money before
anything is published (`publish.holding`), and a take-down that deletes the
server with what people entered on it. The SSH release and its codes come from
`packages/ssh-publish`, and its production-ready check from
`packages/publish-contract`, as for the server plugin.

The account screen records what the person agreed to as `digitalocean.choice`:
the size, the place, the monthly price they were shown, and the DigitalOcean
team their sign-in bills, which the provider names in its token answer. Three
actions work on the server, each with its own agent. All three play the
plugin's one role and start through its own starter with `startAlone`, so only
one run at a time makes, publishes to or deletes the server. `create`'s agent
holds one tool, `digitalocean_create`, which makes nothing that publishes; the
publish agent holds the SSH release and status, bound to the hub-made key; the
remove agent holds only deleting the server and asking DigitalOcean about it.
`create` and `remove` list the key in `provisions`, so both start without it.
`publish` binds the key and starts only once the hub holds it, which is only
after `create` bound it to a server and until the key is revoked.

The tools keep their notes in one value, `digitalocean.server`: its stage
(`creating` while a create is under way, `bound` once the hub bound the key),
the server's id once known, its address once bound, the label, the team and the
tries made for the agreed choice. It is cleared when the server is deleted or
found gone.

The provisioning steps live in `plugins/digitalocean/src/provision.ts`, written
against a small seam (`account`, `price`, `find`, `server`, `create`,
`destroy`, `settle`) that DigitalOcean's API client implements over the shared
`signedInHttpJson`. The client retries only after a refused sign-in, so a
create that timed out or failed is never sent twice. One call of
`digitalocean_create` keeps these promises:

- No server is made unless the live account can make one, bills the team the
  person agreed to, and asks the price they were shown. A price that moved
  either way is recorded as `digitalocean.quote`, which the screen shows when
  it opens again; a locked account's refusal quotes DigitalOcean's own words.
- DigitalOcean reports a server of another team as not there, so
  `digitalocean.server` records the team a server is made under. No tool takes
  a server as gone, or deletes, revokes or clears anything, until the live
  sign-in reaches that team (`team_changed`, or `team_unknown` when
  DigitalOcean does not say).
- A server is made only after `digitalocean.server` says a create is under way
  and `publish.holding` records what it costs, and only while no server has the
  hub's unguessable label as its name, looked for long enough to outlast
  DigitalOcean's listing lag. A create that timed out or failed on
  DigitalOcean's side may have made the server, so it is never sent again: the
  call looks for the label instead, and when it finds none it leaves the
  holding for the next call, which clears it only after its own wait.
- The call makes the server's host key pair in memory and hands it to
  DigitalOcean in the server's user-data, which also turns password sign-in
  off; the hub pins its first sign-in to that key's fingerprint. Builder's own
  key reaches the server through the account's SSH key list. Once the hub has
  bound the key, `digitalocean.server` records it as bound, and then that entry
  in the SSH key list is deleted. A failure there leaves only a public key
  behind, which the next call that finds the server up, or the take-down,
  deletes.
- Making, waiting and binding happen in one call, bounded to nine minutes,
  inside the ten an agent run has. The calls after the wait can take up to
  five, so a server has until four minutes after the call started to take the
  key; servers have taken it about two and a half minutes after their
  create. A server that has not taken the key by then, or whose key the hub
  will no longer bind, is deleted in the same call. So is an unbound server
  with the label that an earlier, ended run left, since its host key ended with
  that run. One agreed choice makes three servers at most; choosing again on
  the screen allows three more.
- A server is deleted only when its name is the label and, once the hub has
  bound one, only the bound one at its bound address. It counts as gone only
  when DigitalOcean no longer knows its id or, with no id recorded, when
  nothing has the label once the listing's lag has passed. Only then is
  `publish.holding` cleared, or at once when DigitalOcean refused the create or
  the sign-in outright.
- A bound server found gone is forgotten at once: `create` clears
  `digitalocean.server`, the choice, the holding and this target's release in
  one write, then revokes the key and answers `server_gone`. It never makes a
  server in its place. The next step is the "Publish to DigitalOcean" screen,
  where the person chooses a server and agrees to its price, then `create` and
  `publish` on a new, empty server, all under the same go-ahead to publish. A
  bound server at another address than the one bound answers
  `address_differs`, and nothing publishes to or deletes it. A server found up
  with no holding recorded gets its holding back.

The take-down acts only on the person's go-ahead for what is recorded now,
which its tool checks itself as well as through the `removable` check, which
cannot be skipped. With no key ever issued it only clears the records.
Otherwise it looks for the server by its recorded id and by the label, deletes
each one it finds, waits until DigitalOcean no longer knows it, then revokes
the hub's key and clears, in one write and in this order, `publish.release`
when it is this target's, `publish.holding`, `digitalocean.server` and
`digitalocean.choice`. A take-down stopped part way is finished by the next
one, and a new server needs a new answer. When
DigitalOcean refuses the sign-in, it clears nothing and names the server, so
the person can delete it there themselves. Looking never makes a key: only
`create` asks the hub for one. The risk left by the host key traveling in
user-data is set out under Hub-made server keys above.

## Documents and versions

A document has a kind, a title and a sequence of versions. Each version has
content and a content hash, and may carry open questions for the person and,
for the approaches, structured options for side-by-side comparison. Any kind
can be filed: the planning documents (problem brief, constraints, approaches,
product requirements, build plan) are the ones a fact can name plainly, and
any other kind, such as a user manual or a competitor analysis, is named
through the input field it was written under.

- Text documents are written whole by a writer, the worker or the analyst.
- A design option is filed from a designer's workspace once the design check
  passes; the design is filed when the person approves or chooses an option.
- The app is filed from the coder's workspace each time its checks pass.

The hub assigns each version's id, number and hash. Writing a version is never
an approval. A designer's or coder's workspace starts with the documents it
works from laid out as read-only files, and its assignment opens by naming
them, so it starts from them instead of spending turns fetching each one.

## Approvals

Only a person approves, and an approval covers exact versions. Approving a
document is answering the writer's `approve` screen; choosing a design is
answering the designer's `review` or `choose` screen; either can also be done
from the document or design itself without being asked. In every case the hub
records the approval from what the person did, for the version they were shown,
and never from what an agent reported.

- Versions and hashes come from the hub, never from model input, so an
  approval cannot be pointed at a version the person did not see.
- An answer approves only what its question asked for: the hub refuses one
  that approves anything else, or a version that is no longer the newest.
- A person who hands approvals to Builder, on the project plugin's screen or in
  Settings, has every filed planning document count as approved. A plan step
  whose approval is required still waits for their own.
- A tool marked `approval: "ask"` asks the person before a call inside a run,
  such as the coder adding a package that no approved build plan names while
  New packages is set to Ask me first. "Always" stands for the rest of that
  run.

## Questions

A question asked with `question`, or a screen opened with `execute`, pauses the
coordinator's call until the person answers, with no timer of its own. The
question is a gate in the run's log, so it survives a reload and a restart. The hub
lists the run's questions with their status, and the interface answers through
the hub, by the id the run gave each question. Anything the person types while
a question is open is their answer. Questions are never modeled as approvals.

A coordinator run that has grown long or ended is replaced by a new run that
opens on the earlier conversation, so the hub also reads the project's earlier
coordinator runs' questions from their own logs: the conversation route returns
them ahead of the current run's. A question whose run ended before it was answered stays in the
conversation, closed to answers.

## The app repository and live preview

Each project has one git repository for its code, and its main branch is the
saved app. It is a bare repository on the hub's data volume, written in
process; no run gets access to it. When a coder's checks pass, the hub saves the
workspace's app to main and files it as an app version. A first build that names a starter has the starter's files written onto
main before the coder's workspace opens, with the starter's checks and run command
saved as the project's `stack.*` values. A project whose main holds no app,
such as an imported one, shows its last filed app instead.

A workflow action may also declare `writesToFolder`, one folder of the app's
code it can write files to. Its live run saves files through its tools' `hub`,
and the hub commits them to main under that folder
as itself and answers main's version. Files main
already holds make no commit. The write adds and replaces files and deletes
none. The hub refuses when the run's action can write to no folder, when the app
repository holds no app, and while a run that writes code is working, because
that run saves only on top of the main it started from.

The live preview runs the project's program in its own sandboxed process per
project, when the project's `stack.run` value says how it starts; a project
without one serves nothing to open. While a coder works, the preview follows
the coder's workspace; afterwards it runs the saved app. It installs packages
when they change, restarts on file changes, restarts a crash once and then
waits for the next change, and stops when no one has had the project open for a
short while. Each project's app is served from its own origin, and a request
reaches it only when the hub would show that person the project; the hub's
cookies never reach the app.

## Sandboxes

The designer's and coder's shell, file and browser tools run inside a sandbox,
one process per open workspace, with a file policy (the workspace
is writable; filed inputs, skill packs and the design are read-only) and a
network policy (any public website unless the person limits it to the npm
registry). Browser tools reach only the app running in the same sandbox. The
sandbox reads the system's own folders, the workspace and Bun; an operator
lists any other toolchain's folders in `SANDBOX_TOOLCHAIN_PATHS`. A workspace
belongs to a project slot, not a run, so installed packages stay between runs; a
run that ends without its work saved leaves the slot to be rebuilt from the
saved app.

The worker runs the agents and their tools, and is trusted: the coordinator,
every specialist and every plugin tool are Builder's own code, and a
credential's material is in the worker's memory while a tool uses it. What the
model directs runs in the sandbox.

## Models and profiles

A provider is a connected source of models: an API key (Anthropic, OpenAI,
Google Gemini, xAI) or a subscription login (ChatGPT, xAI). A profile maps
four tiers (Low, Medium, High, Max) to one model and reasoning effort each.
Each role names a model setting, and each setting has a default tier. The
coordinator's setting is the hub's; every other is declared by the plugin whose
role runs on it:

| Model setting | Tier   | Declared by                |
| ------------- | ------ | -------------------------- |
| Coordinator   | Medium | the hub                    |
| Writer        | Medium | writer, worker and analyst |
| Reviewer      | Low    | writer                     |
| Designer      | High   | designer                   |
| App builder   | High   | coder                      |
| Presenter     | Medium | presenter                  |

A profile can move a setting to another tier without changing its model and
effort bindings. The xAI profiles put the writer on Low and the coordinator,
reviewer, designer and app builder on Medium. These assignments are frozen with
the project's profile, so a project keeps the ones it started with.

Every provider ships a ready-made profile, and a person can make their own. A
person chooses only a profile, never a model per role. A project resolves its
profile when its coordinator starts and keeps it for its whole life
([how it resolves](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md#model-profile-choice)).

## Preferences

Preferences are a registry of named choices, each with options and a default,
and the roles it guides. A person's choices live in their settings; a project
freezes its creator's choices and model profile when it starts, and a screen's
answer can change one for the project, as the hand-over screen does. Each role
reads the resolved preferences it names as guidance; the hub reads them where
they change behavior (approval gating, package installs, network access).

## What the hub stores

Builder's tables are in `apps/hub/src/db/schema.ts`, in the database's
`public` schema: people and sessions, tenants, memberships and roles, projects,
documents, credentials, settings and the records below. Runs and their logs are
Core's, in the `core` schema, and the hub reads them only through `RunControl`.
The plugin machinery uses these:

- `project.plan`: the saved plan, its steps and the person's marks on them;
  null until the coordinator or the person first saves one.
- `project.values`: each declared project value as saved, by name, except a
  style-token value once the project has a filed design.
- `project.following`: the handles of the ready-made plans the project
  follows, each until the fact that ends it holds or its group leaves the plan.
- `project_coordinator`: each project's coordinator runs, one of them active.
- `run_action`: one row per specialist run the coordinator started, keyed by
  the run: the plugin and action, the plan step it does when `execute` could
  tell, the record the action's start kept for it, and what blocked it when it
  reported a block.
- `check_run`: one row per run of a check, or per person's skip of one: the
  plugin, action and input, the versions of everything it read, pass, fail or
  skipped, its summary and evidence, and who triggered or skipped it.
- `gate_answer`: one row per gate the person answered, by run and gate, taken
  before an answer saves anything, so a second answer to the same question is
  refused.
- `tool_grant`: an "always" answer to a tool's approval, for the rest of that
  run.

## The client API and interface

The client API is a typed library over the hub's HTTP API. The interface uses
only that library and the shared contract types; it never imports server code
or the database. Every action in the interface is an authenticated API call
that other clients can make too.

Plugin screens are compiled into the interface when it is built: it bundles
each plugin's manifest, its actions' definitions, views and shipped data, and
nothing else from the folder, since the rest is the hub's and may not run in a
browser. So a new plugin folder needs the interface rebuilt.

## Design decisions

- No fixed path. The coordinator composes the work from plugins, and order
  comes from what each action requires and the gates on the saved plan, not
  from a stage machine. A small change stays small because nothing in the code
  makes it pass through documents it does not need.
- One way to act. The coordinator acts only through `execute` and sets the
  plan only through `plan`, so every start, check and screen passes the same
  checks.
- The host names no plugin. Roles, wording, starters, themes, values and the
  facts a plugin's work is about are declared by the plugin, so adding or
  renaming a specialist changes only its own folder.
- Agent behavior lives in agent definitions and tools. Prompts describe the
  task and the domain. Turn order, reply termination and loop detection are
  the agent loop's job. Hub code covers human decisions and tenant state.
- Use the runtime's machinery. Runs, the agent loop, gates, child runs,
  compaction, leases and failure records come from Core rather than being
  rebuilt in the hub.
- Native state over model output. Progress, where a plan step stands, the
  person's next step and decisions are read from run status, run events, check
  records and approval records, never from parsing what a model wrote.
- Deterministic code over model turns. Anything code can do, code does:
  assignment messages, checks, starting the app, filing snapshots, notes when a
  specialist ends.
- Refusals teach. Every refusal names every wrong field and what it takes, and
  the guidance and the refusal come from the same descriptions.
- Exact versions everywhere. Assignments pin documents by version and hash;
  approvals bind to the hash the hub computed.
- Model-agnostic. Roles are bound to model settings and tiers, and a profile
  maps tiers to a provider's models, so any connected provider can run any
  role.
- Configuration holds wording. What a person reads of a plugin's action lives
  in that action's definition; the hub's own wording lives in its
  configuration, and the interface's in its own.

## Failure handling

- Refusals are results. A tool that cannot act returns the reason and what to
  do instead, and the underlying error code passes through unchanged.
- A helper that loses access hands back. An access refusal is a tool result
  like any other: the helper replies with what it finished and what remains,
  and the coordinator starts a fresh one.
- Run outcomes come from the run. A failed run's cause is read from its own
  terminal events.
- A specialist's end always reaches the coordinator. Core hands every child's
  end, failed or cancelled included, to its parent, and the hub's note says
  what happened so the coordinator can start the work again.
- The coordinator does not end by failure. A model failure, a brake or a
  compaction failure becomes a reply to the person, and the run stays usable.
  It ends only when the project is archived or deleted, or when a run that
  opens on its conversation replaces it.
- A restart loses no run. Runs continue from their logs; a model call cut off
  by a worker that stopped is asked again, and every tool that changes the hub
  is safe to run twice.
- A changed agent definition takes over the runs in flight: a worker serving
  the new definition decides runs that name an earlier one.
- Runaway model output that repeats one passage is cut off and sampled again,
  and long histories are compacted to fit the model's context.
- Unavailable is a state. A project with no usable model provider says why and
  waits; nothing falls back silently to another provider.
- Capacity. A worker decides up to `WORKER_CONCURRENCY` runs at once; a run
  that waits for a worker counts as not working, and the run stream tells the
  interface when no worker has taken a run for a while.
