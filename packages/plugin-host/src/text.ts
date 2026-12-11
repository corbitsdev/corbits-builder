import {
  FileValue,
  inputText,
  LinkValue,
  type CheckActionBuilder,
  type Fact,
  type Field,
  type ValueDeclaration,
} from "@corbits-builder/plugin";
import type { settingsGuidance } from "./settings.ts";
import type { Choice, Plugin, ScreenAction } from "./plugins.ts";

// A fact in plain words, as the catalog has it from the plugins.
type FactText = (fact: Fact) => string;

// The word that fits how many things a line names.
const forCount = (count: number, one: string, many: string) => {
  if (count === 1) return one;
  return many;
};

// What the coordinator reads about execute, the facts an action requires, and why nothing started.

export const EXECUTE_DESCRIPTION =
  "Start a specialist's action, run a check, or open a screen for the person, by the plugin's handle and the action's name as discover lists them. A workflow action starts its specialist and returns at once with { started, runs: [{ runId }], presents, advice }, where advice is what its plan step suggested doing first; each run's report arrives later as a message that begins with its run id. Independent pieces of work can start in the same turn, one execute each. A check returns its record, { ran, result, summary, evidence }, or, for one that keeps trying, its checkId now and its result later as a hub note. A screen waits for the person and returns { output }, their answer, or { reply } when they wrote back instead. When the person's approval is all that holds a start back and one screen gives it, execute shows that screen and starts the action once they answer; if they write back instead, nothing starts. A refusal starts nothing and says why. When the action lacks something, it names which action makes it true: start that first or ask the person. When the person declined the action's plan step, or asked to be consulted before it, carry on with the rest of the plan. A ready-made plan is added with the plan tool, not started here.";

export const RUNS_DESCRIPTION =
  "See and steer the runs you started with execute. list returns each run you started in this project that is at work or ended lately, with its plugin and action, status, state while it runs, when it started, its last activity, and why a failed run stopped. A run's report reaches you as a message when it replies, so there is nothing to wait for. stop returns which runs it stopped and which had already ended; what a stopped run filed or pushed is kept. A run id that is not one of yours is refused with the list of yours.";

export const PLAN_DESCRIPTION =
  "Keep the project's plan, which shows the person what is coming and where work of several steps stands, and holds each step until what it waits for is true. It is the only way a plan is set. Each operation answers with the plan as it now stands, each step with its id; pass that id as execute's step when you start the step. Take up a ready-made plan with add and plan when one fits the kind and scope of the request (which also has the project follow it while its group is on the plan), or write your own with set from the actions that fit. Once added, a ready-made plan's steps can be adjusted like any others: add your own before, after or between them, inside its group or next to it, and remove those that do not fit. A refusal saves nothing. It names each wrong field, or the first step the plan cannot hold, such as an action that is not installed or an input that does not fit: correct it and call again. Adding a ready-made plan whose work is already done is refused too: start the action the person's request needs directly.";

// What to do about a run that holds back the next one, named as runIds lists it.
export const startAfter = (runIds: string) =>
  `Its report reaches you as a message: end your turn and call execute again then. If you already have its report, it is saving its last files: call execute again once. To start sooner, runs({ operation: "stop", runIds: [${runIds}] }) stops it; then call execute again.`;

/**
 * What a run's assignment says about the project values its tools save. A run offered
 * report_values saves values as it learns them; a run whose tools save them is told so, and does
 * not go looking for a way to save them itself.
 */
export const savedByToolsText = (writes: readonly string[]) =>
  `\n\nYour own tools save ${writes.join(", ")} to the project themselves; there is nothing for you to save or report about ${forCount(writes.length, "it", "them")}.`;

/**
 * The values of writes that a run's agent may save with report_values. Only the person or a
 * plugin's tool code saves a private value, because a model saving it would have to read it.
 */
export const modelWrites = (values: Values, writes: readonly string[]) =>
  writes.filter((name) => !values.get(name)?.private);

/** What a run's assignment says about the project values it may save as it learns them. */
export const writesText = (values: Values, writes: readonly string[]) =>
  [
    "\n\nWhen you learn any of these about the project, save it with report_values, giving its name and value; it saves only these:",
    ...writes.map(
      (name) =>
        `- ${name} (${[values.get(name)?.type].flat().join(" or ")}): ${values.get(name)?.about}`,
    ),
  ].join("\n");

export const DISCOVER_DYNAMIC_DESCRIPTION =
  'Find what you can do for the person: every piece of work you can start is a plugin. Pass query with what they asked for, in their words, or group to list every plugin in that group. Each plugin comes in a line, with a line for each action saying what it is for and whether it can start or open now, or what it needs first. The project\'s values follow. Pass plugin, and action, for that action\'s full guidance and the input it takes; read it before you first start or open an action. Specialist actions are started with execute. A ready-made plan is taken up with plan({ operation: "add", plan: handle }), which puts its steps on the project\'s plan. When none fits, write the plan yourself with plan({ operation: "set", steps }) from the actions that do. A screen action is shown to the person with execute({ plugin, action, input }).';

/** Missing facts that together make one alternative, with the installed actions that make them true. */
const missingText = (
  facts: readonly Fact[],
  makers: readonly string[],
  factText: FactText,
) => {
  const text = facts.map(factText).join(" and ");
  if (makers.length === 0) return text;
  return `${text} (${[...new Set(makers)].join(" or ")} makes this true)`;
};

/**
 * What an action lacks of its own requirements: each missing fact, or each alternative when it has
 * several, in plain words with what makes it true.
 */
export const missingTexts = (
  own: readonly (readonly Fact[])[],
  makers: (fact: Fact) => string[],
  factText: FactText,
) => {
  const [only] = own;
  let alternatives = own;
  if (own.length === 1 && only) alternatives = only.map((fact) => [fact]);
  return alternatives.map((facts) =>
    missingText(facts, facts.flatMap(makers), factText),
  );
};

/** Why a plan step whose run completed has not finished: what it makes true does not hold. */
export const unfinishedText = (missing: readonly Fact[], factText: FactText) =>
  `Its run ended, but ${missing.map(factText).join(" and ")} does not hold.`;

// Explains why a step cannot wait on an approval that only its own action can unlock.
export const gateNeverOpens = (
  wanted: string,
  makers: readonly string[],
  needed: string,
) =>
  `Cannot wait on ${wanted}: only ${makers.join(" or ")} grants it, and that requires ${needed} from this step. Move the approval to a later step or remove it.`;

/** What an action requires, in plain words; each alternative is enough on its own. */
export const requiresText = (
  requires: readonly (readonly Fact[])[],
  factText: FactText,
) => {
  if (requires.length === 0) return "nothing";
  return requires
    .map((alternative) => alternative.map(factText).join(" and "))
    .join("; or ");
};

/** The guidance line for an action whose run Builder hands project values, or none. */
export const suppliedText = (reads: readonly string[]) => {
  if (reads.length === 0) return [];
  return [
    `Builder gives the run the project's ${reads.join(", ")} itself; do not pass them.`,
  ];
};

type Values = ReadonlyMap<string, ValueDeclaration>;

/** The block a run's assignment carries for the project values its action reads. */
export const assignedValuesText = (
  values: Values,
  read: Readonly<Record<string, unknown>>,
  canReadArtifact = true,
) =>
  [
    "\n\nProject values, as the project has them; follow each that is set:",
    ...Object.entries(read).map(
      ([name, value]) =>
        `- ${name}: ${values.get(name)?.about} ${valueText(value, values.get(name), "assigned", canReadArtifact)}`,
    ),
  ].join("\n");

// What a model reads in place of a private value that is set.
export const PRIVATE_VALUE =
  "Set. Builder keeps what it holds from you; tools that need it read it themselves.";

// How much of a value discover shows; the actions that read it get all of it.
const SHOWN_VALUE = 200;

/** The project's values as discover lists them, each with what it holds now. */
export const projectValuesText = (
  values: Values,
  read: Readonly<Record<string, unknown>>,
) =>
  [
    "Project values (Builder hands each to the actions and screens that read it; the person sets them on screens, and an action that writes one saves it as its run learns it):",
    ...[...values].map(
      ([name, declared]) =>
        `  ${name}: ${declared.about} ${valueText(read[name], declared, "shown")}`,
    ),
  ].join("\n");

// What the plan step an action does asks of it that the project lacks: the person's go-ahead, which
// holds the step back, and the rest, which is advice.
// waitsFor names the earlier plan steps, by title, that must finish first; it holds the step back too.
export type StepGate = {
  step: string;
  goAhead: Fact[];
  waitsFor: string[];
  advice: Fact[];
};

export type Readiness = {
  // For each of the action's own alternatives, what it still lacks; empty when one holds.
  own: Fact[][];
  // What each plan step the action does asks of it that the project lacks.
  steps: StepGate[];
};

/** Whether nothing holds an action back: what it needs of its own and the person's go-ahead. */
export const isReady = ({ own, steps }: Readiness) =>
  own.length === 0 &&
  steps.every(
    ({ goAhead, waitsFor }) => goAhead.length === 0 && waitsFor.length === 0,
  );

/** What the plan steps suggest doing before an action that started anyway, and why; empty for nothing. */
export const stepAdvice = (
  steps: readonly StepGate[],
  makers: (fact: Fact) => string[],
  factText: FactText,
) =>
  steps
    .filter(({ advice }) => advice.length > 0)
    .map(
      ({ step, advice }) =>
        `The plan step "${step}" suggests doing this first: ${advice
          .map((fact) => missingText([fact], makers(fact), factText))
          .join(
            "; ",
          )}. The plan orders the work so each step builds on what the one before made; this started without it.`,
    )
    .join("\n");

export const unknownPlugin = (handle: string, startable: readonly string[]) =>
  [
    `${JSON.stringify(handle)} is not an installed plugin, so nothing was started.`,
    "",
    `What execute starts, as plugin and action: ${startable.join(", ")}.`,
    "Call again with plugin and action set to one of them, or use discover to find one for what the person wants.",
  ].join("\n");

export const unknownAction = (
  handle: string,
  asked: string | undefined,
  actions: readonly { action: string; description: string }[],
) => {
  let refusal = `${handle} has no action ${JSON.stringify(asked)}, so nothing was started.`;
  if (asked === undefined)
    refusal = `${handle} is a specialist and execute needs one of its actions, so nothing was started.`;
  return [
    refusal,
    "",
    "Its actions:",
    ...actions.map(({ action, description }) => `  ${action}: ${description}`),
    "",
    "Call again with action set to one of them.",
  ].join("\n");
};

/** Why runs did nothing with run ids that are not runs the coordinator started here. */
export const unknownRuns = (
  unknown: readonly string[],
  yours: readonly { runId: string; plugin: string; action: string }[],
) => {
  let lead = "Your runs:";
  if (yours.length === 0)
    lead = "You have started no runs here yet; execute starts one.";
  return [
    `${unknown.join(", ")} ${forCount(unknown.length, "is not a run", "are not runs")} you started in this project, so nothing was stopped.`,
    "",
    lead,
    ...yours.map(
      ({ runId, plugin, action }) => `  ${runId}: ${plugin} ${action}`,
    ),
    "",
    "Call again with runIds from that list.",
  ].join("\n");
};

/** Why execute did not start or open an action of a plugin the person turned off in Settings. */
export const pluginTurnedOff = (name: string, title: string) =>
  `${name} was not started: the person turned ${title} off in Settings. Do not start it another way; carry on with the rest of the work, and tell the person if it needs ${title}.`;

/** Why execute does not open the screen the host shows for a step held back while its plugin is off. */
export const heldBackScreen = (name: string) =>
  `${name} was not opened: Builder opens it itself when execute reaches a step whose plugin the person turned off. Do not call it; carry on with the rest of the work.`;

/** A plugin's settings as discover and a started run read them. */
export const pluginSettingsText = (
  title: string,
  enabled: boolean,
  guidance: string | undefined,
  settings: ReturnType<typeof settingsGuidance>,
) => {
  const lines = [
    `Settings of ${title}, read only; the person changes them in Settings:`,
  ];
  if (!enabled)
    lines.push(
      "- Turned off: do not suggest its work. When execute reaches a plan step of it, Builder asks the person whether to skip that step.",
    );
  if (guidance !== undefined) lines.push(guidance);
  for (const setting of settings) {
    const said = [`- ${setting.label}: ${JSON.stringify(setting.value)}`];
    if (setting.guidance !== undefined) said.push(setting.guidance);
    lines.push(said.join(" "));
  }
  return lines.join("\n");
};

/** Why execute did not start a step the person declined on the plan. */
export const stepDeclined = (name: string, title: string) =>
  `${name} was not started: the person declined this step ("${title}"); they can undo that on the plan. Do not start it another way; carry on with the rest of the plan.`;

/**
 * Why execute did not start an action that needs a credential its plugin makes, when no action
 * that makes it has made it yet. No form can give it, so the person is not asked.
 */
export const notProvisioned = (
  name: string,
  about: string,
  makers: readonly string[],
) =>
  `${name} was not started: it needs ${about}, which ${makers.join(" or ")} makes, and that has not finished yet. Start ${forCount(makers.length, "it", "one of them")} first, or wait for the run that makes it to end, then call execute again.`;

/** Why execute did not start a step the person asked to be consulted on before it starts. */
export const stepAwaitsGoAhead = (name: string, title: string) =>
  `${name} was not started: the person asked to be consulted before this step ("${title}"); they give the go on the plan. Do not start it another way; carry on with the rest of the plan.`;

/** What the plan tool's answers remind the coordinator of. */
export const PLAN_STEP_REMINDER =
  "When you start one of these steps with execute, pass its id as step.";

/** The optional steps not started once every other step is done, which a done report once left out silently. */
export const optionalLeft = (titles: readonly string[], asks: boolean) => {
  const named = titles.map((title) => `"${title}"`).join(", ");
  if (asks)
    return `Every other step is done. Offer these optional steps to the person as a quick yes or no before saying the work is done, and say which they left out: ${named}.`;
  return `Every other step is done. The person lets you decide on these optional steps; when you say the work is done, say which you left out: ${named}.`;
};

/** Why a ready-made plan is neither started with execute nor held as one plan step. */
export const readyPlanIsAdded = (handle: string) =>
  `${handle} is a ready-made plan, not an action, so it is neither started nor held as one step. Take it up with plan({ operation: "add", plan: "${handle}" }), which puts its steps on the project's plan as a group and has the project follow it.`;

const screenCall = (plugin: string, action: string) =>
  `execute({ plugin: "${plugin}", action: "${action}", input })`;

const RAN = {
  pass: "passed",
  fail: "failed",
  skipped: "was skipped by the person",
};

/** How a screen action is opened, as its guidance ends. */
export const screenText = (plugin: string, action: string) =>
  `Open it with ${screenCall(plugin, action)}.`;

/**
 * What a finished run's report tells the coordinator about the screens that can show its work to
 * the person, in Builder's note after the specialist's own words.
 */
export const presentsText = (
  plugin: string,
  screens: readonly { action: string; when: string }[],
) =>
  [
    `To show this to the person, open the ${plugin}'s screen that fits; Builder fills in the newest version itself:`,
    ...screens.map(
      ({ action, when }) => `- The ${action} screen, when: ${when}`,
    ),
  ].join("\n");

export const readyPlanDone = (handle: string, ends: Fact, factText: FactText) =>
  `${handle} was not added, so the plan was not changed: what ends it already holds (${factText(ends)}). Start the action the person's request needs directly.`;

export const readyPlanFollowing = (handle: string) =>
  `${handle} was not added, so the plan was not changed: the project is already following it. Show the plan with plan({ operation: "show" }) to see where its steps stand.`;

/** A ready-made plan's guidance, how it combines with the others the project is following, and where each step stands. */
export const readyPlanFollowed = (
  handle: string,
  others: readonly string[],
  guidance: string,
  steps: readonly { name: string; readiness: string }[],
) => {
  const lines = [
    `The project is now following the ${handle} plan. It keeps following it until what ends it holds or its group is taken out of the plan.`,
  ];
  if (others.length > 0)
    lines.push(
      `It is also following ${others.join(", ")}. Each step on the plan waits only for the approval it carries.`,
    );
  lines.push(
    "",
    guidance,
    "",
    "Where each step stands now:",
    ...steps.map(({ name, readiness }) => `  ${name}: ${readiness}`),
  );
  return lines.join("\n");
};

export const DISCOVER_NEEDS_ONE =
  "Pass one of query, with what the person asked for, group, or plugin.";

export const DISCOVER_ACTION_NEEDS_PLUGIN =
  "Pass action with the plugin whose action it is.";

/** What discover's listing says of a plan the coordinator writes itself. */
export const DISCOVER_OWN_PLAN =
  'When no ready-made plan fits the work, write the project\'s plan yourself with plan({ operation: "set", steps }) from the actions that do.';

/** What discover's listing ends with: how to read an action in full. */
export const DISCOVER_MORE =
  "For an action's full guidance and the input it takes, call discover({ plugin, action }); discover({ plugin }) gives all of a plugin's.";

// A plugin as discover names it among the others with its handle.
const named = ({ label, package: name }: Plugin) => {
  if (label === name) return name;
  return `${label} (${name})`;
};

/** discover's line on a handle several installed plugins share: the one the project uses and the others. */
export const choiceText = ({ handle, using, others, missing }: Choice) => {
  const lines = [
    `${handle}: using ${named(using)}; also installed: ${others.map(named).join("; ")} (the person can switch on the project's values).`,
  ];
  if (missing !== undefined)
    lines.push(
      `The project's values select ${missing}, which is not installed, so it uses the default.`,
    );
  return lines.join(" ");
};

// How discover marks an action that opens a screen.
const screenMark = (screen: boolean) => {
  if (screen) return " (screen)";
  return "";
};

/** A specialist as discover lists it: a line for it, then one for each action. */
export const specialistListing = (
  handle: string,
  description: string,
  actions: readonly {
    action: string;
    screen: boolean;
    when: string;
    now: string;
  }[],
) =>
  [
    `${handle}: ${description}`,
    ...actions.map(
      ({ action, screen, when, now }) =>
        `  ${action}${screenMark(screen)}: ${when} Now: ${now}.`,
    ),
  ].join("\n");

/** A ready-made plan as discover lists it: a line for it, then one for each step. */
export const readyPlanListing = (
  handle: string,
  description: string,
  following: boolean,
  steps: readonly { name: string; readiness: string }[],
) => {
  let standing = `Take it up with plan({ operation: "add", plan: "${handle}" }), which puts its steps on the project's plan and has the project follow it.`;
  if (following) standing = "This project is following it.";
  return [
    `${handle} (ready-made plan): ${description} ${standing}`,
    ...steps.map(({ name, readiness }) => `  step ${name}: ${readiness}.`),
  ].join("\n");
};

export const noActionFound = (
  handle: string,
  asked: string,
  actions: readonly string[],
) => {
  if (actions.length === 0)
    return `${handle} has no actions. Call discover({ plugin: "${handle}" }) for its guidance.`;
  return `${handle} has no action ${JSON.stringify(asked)}. Its actions: ${actions.join(", ")}. Call discover again with one of them.`;
};

// Each plugin found, with what status says of it for the project when discover knows the project.
export const foundPlugins = (
  found: readonly Plugin[],
  status: (plugin: Plugin) => string[] = () => [],
) =>
  found
    .map((plugin) =>
      [
        `${plugin.builder.handle} runs a ${plugin.builder.runs}. Groups: ${plugin.builder.groups.join(", ")}.`,
        plugin.guidance,
        ...status(plugin),
      ].join("\n"),
    )
    .join("\n\n");

// Appended after the person's words, so the person's view strips from the lead to the end.
export const PLUGIN_HINT_LEAD =
  "\n\nBuilder's note, not written by the person: Builder noticed plugins that may fit this message.";
export const PLUGIN_HINT_END =
  "If none fits, call discover or carry on without a plugin.";

export const pluginHint = (screens: readonly ScreenAction[]) =>
  [
    PLUGIN_HINT_LEAD,
    ...screens.map(
      ({ name, plugin, action, description }) =>
        `- ${name}: ${description} Open it with execute({ plugin: "${plugin}", action: "${action}" }); Builder supplies the values it reads.`,
    ),
    PLUGIN_HINT_END,
  ].join("\n");

/** Why a tool call was not run, every wrong field at once, then everything the tool takes. */
export function wrongCall(
  tool: string,
  outcome: string,
  wrong: readonly { field: string; problem: string }[],
  fields: Record<string, Field>,
) {
  let count = `${wrong.length} fields are`;
  if (wrong.length === 1) count = "One field is";
  const lines = [`${tool} was not run, so ${outcome}. ${count} wrong:`];
  for (const { field, problem } of wrong) {
    if (Object.hasOwn(fields, field)) lines.push(`  ${field}: ${problem}`);
    else lines.push(`  ${field}: ${tool} takes no ${field}`);
  }
  return [
    ...lines,
    "",
    `What ${tool} takes:`,
    inputText(fields),
    "",
    "Call again with every field above corrected.",
  ].join("\n");
}

// Assignments add reading instructions; discover shows the same value in a bounded preview.
function valueText(
  value: unknown,
  declared: ValueDeclaration | undefined,
  mode: "assigned" | "shown",
  canReadArtifact = true,
) {
  if (value === null) return "Not set.";
  if (declared?.private) {
    if (mode === "assigned") return PRIVATE_VALUE;
    return `Now: ${PRIVATE_VALUE}`;
  }
  let text: string;
  let instruction = "";
  if (LinkValue.allows(value)) {
    text = value.link;
    instruction =
      "\n  This is a link the person gave; what it points to is the value.";
  } else if (FileValue.allows(value)) {
    text = value.name ?? value.file;
    if (canReadArtifact) {
      instruction = `, a file the person attached.\n  Read it with read_artifact({ artifactId: "${value.file}" }).`;
    } else {
      instruction =
        ", a file the person attached (not readable directly in this workspace; ask the coordinator if you need its contents).";
    }
  } else {
    text = JSON.stringify(value);
    if (mode === "shown" && text.length > SHOWN_VALUE)
      text = `${text.slice(0, SHOWN_VALUE)}… (shortened from ${text.length} characters; the actions that read it get all of it)`;
  }
  if (mode === "assigned") return `Value: ${text}${instruction}`;
  return `Now: ${text}`;
}

/** Whether an action could start, or a screen open, now, in a line for discover and a ready-made plan's steps. */
export function readinessText(
  readiness: Readiness,
  factText: FactText,
  ready = "can start now",
) {
  const facts = (list: readonly Fact[]) => list.map(factText).join(" and ");
  const parts: string[] = [];
  if (isReady(readiness)) parts.push(ready);
  if (readiness.own.length > 0)
    parts.push(`needs: ${requiresText(readiness.own, factText)}`);
  for (const { step, goAhead } of readiness.steps)
    if (goAhead.length > 0)
      parts.push(
        `needs the person's go-ahead, which the step "${step}" asks for: ${facts(goAhead)}`,
      );
  for (const { waitsFor } of readiness.steps)
    if (waitsFor.length > 0) parts.push(`waits for: ${waitsFor.join(" and ")}`);
  for (const { step, advice } of readiness.steps)
    if (advice.length > 0)
      parts.push(`the step "${step}" suggests first: ${facts(advice)}`);
  return parts.join("; ");
}

/**
 * Why execute did not start a workflow action or show a screen, naming each missing fact and what
 * makes it true.
 */
export function unmetRequirement(
  handle: string,
  { own, steps }: Readiness,
  makers: (fact: Fact) => string[],
  factText: FactText,
  not: "started" | "shown",
) {
  const lines = [
    `${handle} was not ${not}. The project does not have what it needs yet.`,
    "",
  ];
  if (own.length > 0)
    lines.push(
      forCount(own.length, "It needs:", "It needs one of these:"),
      ...missingTexts(own, makers, factText).map((line) => `  - ${line}`),
    );
  const holding = steps.filter(({ goAhead }) => goAhead.length > 0);
  for (const { step, goAhead } of holding) {
    if (lines.length > 2) lines.push("");
    lines.push(
      `The plan step "${step}" asks for the person's go-ahead first:`,
      ...goAhead.map(
        (fact) => `  - ${missingText([fact], makers(fact), factText)}`,
      ),
    );
  }
  for (const { step, waitsFor } of steps.filter(
    ({ waitsFor }) => waitsFor.length > 0,
  )) {
    if (lines.length > 2) lines.push("");
    lines.push(
      `The plan step "${step}" waits for these plan steps to finish first:`,
      ...waitsFor.map((title) => `  - ${title}`),
    );
  }
  lines.push(
    "",
    "Start what makes these true first, or ask the person, then call execute again.",
  );
  return lines.join("\n");
}

/** The plan in a line for discover: how many steps it holds and which the person declined. */
export function planLine(
  steps: readonly { title: string; declined?: unknown }[],
) {
  if (steps.length === 0) return "Plan: none saved yet.";
  const declined = steps.filter((step) => step.declined !== undefined);
  if (declined.length === 0)
    return `Plan: ${steps.length} steps; the person declined none.`;
  return `Plan: ${steps.length} steps; the person declined ${declined.length}, which stay undone until they restore them: ${declined.map(({ title }) => title).join(", ")}.`;
}

/** A check's guidance: what it proves, when to run it, how long it runs and what it takes. */
export function checkText(
  name: string,
  summary: string,
  {
    when,
    unless,
    failed,
  }: { when: string; unless?: string | undefined; failed: string },
  speed: CheckActionBuilder["speed"],
  { requires, input }: { requires: string; input: string },
) {
  const lines = [`${name} (check): ${summary}`, `Use it when: ${when}`];
  if (unless !== undefined) lines.push(`Not when: ${unless}`);
  lines.push(`Requires: ${requires}.`, input, `If it fails: ${failed}`);
  if (speed === undefined || speed === "person")
    lines.push(
      "Run it with execute; Builder checks the project as saved, never work in progress, and execute returns { ran, result, summary, evidence }.",
    );
  else
    lines.push(
      `Run it with execute; Builder tries it every ${speed.retry.everySeconds} seconds for up to ${speed.retry.forSeconds} seconds, so execute returns at once with its checkId and the result arrives later as a hub note.`,
    );
  if (speed === "person")
    lines.push(
      "It waits on the person: when it fails, they can fix what it names and run it again, or skip it.",
    );
  return lines.join("\n");
}

// How long ago, in words: "2 minutes ago".
function ago(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return counted(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return counted(hours, "hour");
  return counted(Math.floor(hours / 24), "day");
}

// "1 day ago" or "3 days ago".
function counted(count: number, unit: string) {
  if (count === 1) return `1 ${unit} ago`;
  return `${count} ${unit}s ago`;
}

/** Where a check stands, from its latest record, as discover lists it after "Now:". */
export function checkStandingText(
  latest:
    | {
        result: "pass" | "fail" | "skipped";
        summary: string;
        createdAt: string;
        current: boolean;
      }
    | undefined,
  at: number,
) {
  if (latest === undefined) return "not run yet";
  const when = ago(at - Date.parse(latest.createdAt));
  if (!latest.current)
    return `${RAN[latest.result]} ${when}, but the project has changed what it looked at since; run it again`;
  if (latest.result === "fail") return `failed: ${latest.summary}`;
  return `${RAN[latest.result]} ${when}`;
}

export function noPluginFound(
  asked: { query?: string; group?: string; plugin?: string },
  groups: ReadonlyMap<string, readonly Plugin[]>,
): string {
  let missing = `No plugin matches ${JSON.stringify(asked.query)}.`;
  if (asked.group !== undefined)
    missing = `No plugin is in the group ${JSON.stringify(asked.group)}.`;
  if (asked.plugin !== undefined)
    missing = `No plugin is called ${JSON.stringify(asked.plugin)}.`;
  return [
    missing,
    "",
    "Groups:",
    ...[...groups].map(
      ([group, plugins]) =>
        `  ${group}: ${plugins.map(({ builder, description }) => `${builder.handle} (${description})`).join("; ")}`,
    ),
    "",
    "Call again with group set to one of them, or carry on without a plugin.",
  ].join("\n");
}
