import { actionSteps } from "@corbits-builder/plan";
import {
  FileValue,
  isActionStep,
  LinkValue,
  wrongFields,
  type Fact,
  type Started,
  type StarterProject,
  type ValueDeclaration,
} from "@corbits-builder/plugin";
import {
  describedSchema,
  type Described,
} from "@corbits-builder/schemas/described-schema";
import type {
  DiscoverContext,
  PlanChildWrite,
  PlanGroupWrite,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import {
  ownValue,
  type ResolvedPluginSettings,
  type WorkAdmission,
  type WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import { type } from "arktype";
import {
  isReadyPlan,
  isSpecialist,
  isSurfaceAction,
  type Action,
  type Catalog,
  type DirectorAction,
  type Plugin,
  type ReadyPlanPlugin,
} from "./catalog.ts";
import {
  gatingSteps,
  isReady,
  readiness,
  requiresText,
  skippedPlanFacts,
  standingOf,
  type Readiness,
} from "./facts.ts";
import { isTurnedOff, settingsGuidance } from "./settings.ts";

/** What the coordinator's tools need from the project they act on, which only the host can do. */
export type Project = StarterProject & {
  following(): Promise<readonly string[]>;
  start(
    action: DirectorAction,
    input: unknown,
    values: string,
    step: string | undefined,
  ): Promise<Started>;
  plan(): Promise<{ steps: readonly PlanViewStep[] }>;
  hasCredential(name: string): Promise<boolean>;
  workStanding(work: WorkAdmission): Promise<WorkStanding>;
};

export const Discover = type({
  "+": "reject",
  "query?": "string > 0",
  "plugin?": "string > 0",
  "action?": "string > 0",
});
export const Execute = type({
  "+": "reject",
  plugin: "string > 0",
  "action?": "string > 0",
  "input?": "Record<string, unknown>",
  "step?": "string > 0",
});

export const DISCOVER_FIELDS = {
  query: { about: "The person's words. Lists the plugins that fit." },
  plugin: {
    about: "A plugin's handle. Shows its guidance and each action's input.",
  },
  action: { about: "With plugin: one action's guidance and input." },
} satisfies Record<keyof typeof Discover.infer, Described>;

export const EXECUTE_FIELDS = {
  plugin: { about: "The plugin's handle, as discover lists it." },
  action: { about: "The action's name, as discover lists it." },
  input: {
    about:
      "The input the action's guidance describes. Leave it out when it takes none.",
  },
  step: {
    about:
      "The id of the plan step this does, as builder set_plan lists it. Leave it out when only one open step has this action.",
  },
} satisfies Record<keyof typeof Execute.infer, Described>;

export const INPUT_SCHEMAS = {
  discover: describedSchema(Discover, DISCOVER_FIELDS),
  execute: describedSchema(Execute, EXECUTE_FIELDS),
};

export type ProjectState = Awaited<ReturnType<typeof projectState>>;

export const readyPlansOf = (catalog: Catalog, handles: readonly string[]) =>
  catalog.plugins
    .filter(isReadyPlan)
    .filter(({ builder }) => handles.includes(builder.handle));

export async function projectState(catalog: Catalog, project: Project) {
  const { facts, personFacts, asksApprovals } = await project.state();
  const following = readyPlansOf(catalog, await project.following());
  const plan = await project.plan();
  const skippedFacts = skippedPlanFacts(catalog, plan.steps);
  return { facts, personFacts, asksApprovals, skippedFacts, following, plan };
}

export const forCount = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

export function missingText(
  facts: readonly Fact[],
  makers: readonly string[],
  factText: (fact: Fact) => string,
) {
  const text = facts.map(factText).join(" and ");
  return makers.length === 0
    ? text
    : `${text} (made by ${[...new Set(makers)].join(" or ")})`;
}

const PRIVATE_VALUE = "Set; Builder keeps it private.";
const SHOWN_VALUE = 200;

export function valueText(
  value: unknown,
  declared: ValueDeclaration | undefined,
  mode: "assigned" | "shown",
) {
  if (value === null) return "Not set.";
  if (declared?.private)
    return mode === "assigned" ? PRIVATE_VALUE : `Now: ${PRIVATE_VALUE}`;
  let text: string;
  let instruction = "";
  if (LinkValue.allows(value)) {
    text = value.link;
    instruction = ", a link the person gave; what it points to is the value.";
  } else if (FileValue.allows(value)) {
    text = value.name ?? value.file;
    instruction = ", a file the person attached; it is in .inputs.";
  } else {
    text = JSON.stringify(value);
    if (mode === "shown" && text.length > SHOWN_VALUE) {
      text = `${text.slice(0, SHOWN_VALUE)}… (shortened; the actions that read it get all ${text.length} characters)`;
    }
  }
  return mode === "assigned" ? `Value: ${text}${instruction}` : `Now: ${text}`;
}

export function wrongCall(
  tool: string,
  outcome: string,
  wrong: readonly { field: string; problem: string }[],
  fields: Readonly<Record<string, unknown>>,
) {
  const count = forCount(
    wrong.length,
    "One field is",
    `${wrong.length} fields are`,
  );
  const lines = [`${count} wrong, so ${outcome}:`];
  for (const { field, problem } of wrong) {
    lines.push(
      Object.hasOwn(fields, field)
        ? `  ${field}: ${problem}`
        : `  ${field}: ${tool} takes no ${field}`,
    );
  }
  lines.push(`Fix ${forCount(wrong.length, "it", "them")} and call again.`);
  return lines.join("\n");
}

export function settingsLines(
  catalog: Catalog,
  resolved: ResolvedPluginSettings,
  handle: string,
) {
  const declared = catalog.pluginSettings.get(handle);
  const settings = ownValue(resolved, handle);
  if (declared === undefined || settings === undefined) return [];
  const entries = settingsGuidance(declared, settings.values);
  if (
    settings.enabled &&
    declared.guidance === undefined &&
    entries.length === 0
  )
    return [];
  const lines = [
    `Settings of ${declared.title}; only the person changes them:`,
  ];
  if (!settings.enabled) {
    lines.push(
      "- Turned off: do not suggest its work. Builder asks the person whether to skip its plan steps.",
    );
  }
  if (declared.guidance !== undefined) lines.push(declared.guidance);
  for (const setting of entries) {
    const said = [`- ${setting.label}: ${JSON.stringify(setting.value)}`];
    if (setting.guidance !== undefined) said.push(setting.guidance);
    lines.push(said.join(" "));
  }
  return [lines.join("\n")];
}

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "the",
  "is",
  "it",
  "of",
  "or",
  "to",
  "for",
  "in",
  "on",
  "my",
  "this",
  "that",
  "with",
  "be",
  "are",
]);

function stem(raw: string) {
  if (raw.length <= 3) return raw;
  let word = raw;
  if (word.length > 5)
    word = word
      .replace(/our(s|ed|ing|ful)?$/, "or$1")
      .replace(/is(e|ed|es|ing|ation)$/, "iz$1");
  if (word.endsWith("ies")) word = `${word.slice(0, -3)}y`;
  else if (word.endsWith("sses")) word = word.slice(0, -2);
  else if (/[^su]s$/.test(word)) word = word.slice(0, -1);
  if (word.length > 5 && word.endsWith("ing")) word = word.slice(0, -3);
  else if (word.length > 4 && word.endsWith("ed")) word = word.slice(0, -2);
  if (/([bdfgklmnprt])\1$/.test(word)) word = word.slice(0, -1);
  if (word.length > 3 && word.endsWith("e")) word = word.slice(0, -1);
  return word;
}

/** The words of a text, lower-cased and trimmed, with common words dropped. */
export const words = (text: string) =>
  new Set(
    (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
      .filter((word) => !STOPWORDS.has(word))
      .map(stem),
  );

function searchPlugins(query: string, plugins: readonly Plugin[]) {
  const asked = words(query);
  return plugins
    .map((plugin) => {
      const { builder, description } = plugin;
      const actions = isSpecialist(plugin) ? plugin.actions : [];
      const weighted: [number, string[]][] = [
        [3, [builder.handle.replaceAll("-", " ")]],
        [3, [builder.when, ...actions.map((action) => action.when)]],
        [1, [description, ...actions.map((action) => action.description)]],
      ];
      let score = 0;
      for (const [weight, texts] of weighted) {
        const field = words(texts.join(" "));
        score += weight * [...asked].filter((word) => field.has(word)).length;
      }
      return { handle: builder.handle, score };
    })
    .filter((ranked) => ranked.score > 0)
    .sort((left, right) => right.score - left.score);
}

const MAX_FOUND = 5;

export function foundBy(
  plugins: readonly Plugin[],
  asked: typeof Discover.infer,
) {
  const { query, plugin } = asked;
  if (query !== undefined) {
    return searchPlugins(query, plugins)
      .slice(0, MAX_FOUND)
      .flatMap(({ handle }) =>
        plugins.filter((each) => each.builder.handle === handle),
      );
  }
  return plugins.filter((each) => each.builder.handle === plugin);
}

export function checkedDiscover(raw: unknown) {
  const outcome = "nothing was found";
  const input = Discover(raw);
  if (input instanceof type.errors)
    return {
      error: wrongCall(
        "discover",
        outcome,
        wrongFields(input),
        DISCOVER_FIELDS,
      ),
    };
  if (
    [input.query, input.plugin].filter((named) => named !== undefined)
      .length !== 1
  ) {
    return {
      error: wrongCall(
        "discover",
        outcome,
        [
          {
            field: "query",
            problem: "Pass one of --query (the person's words) or --plugin.",
          },
        ],
        DISCOVER_FIELDS,
      ),
    };
  }
  if (input.action !== undefined && input.plugin === undefined) {
    return {
      error: wrongCall(
        "discover",
        outcome,
        [{ field: "action", problem: "Pass --action with --plugin." }],
        DISCOVER_FIELDS,
      ),
    };
  }
  return { input };
}

function readinessText(ready: Readiness, factText: (fact: Fact) => string) {
  const facts = (list: readonly Fact[]) => list.map(factText).join(" and ");
  const parts: string[] = [];
  if (isReady(ready)) parts.push("ready");
  if (ready.own.length > 0)
    parts.push(`needs: ${requiresText(ready.own, factText)}`);
  for (const { step, goAhead } of ready.steps) {
    if (goAhead.length > 0)
      parts.push(
        `waits for the person's go-ahead on "${step}": ${facts(goAhead)}`,
      );
  }
  for (const { waitsFor } of ready.steps) {
    if (waitsFor.length > 0) parts.push(`waits for ${waitsFor.join(" and ")}`);
  }
  for (const { step, advice } of ready.steps) {
    if (advice.length > 0)
      parts.push(`"${step}" suggests first: ${facts(advice)}`);
  }
  return parts.join("; ");
}

function readyPlanStep({
  builder,
  description,
}: ReadyPlanPlugin): PlanGroupWrite {
  const key = ({ plugin, action }: { plugin: string; action: string }) =>
    `${plugin} ${action}`;
  const steps = builder.steps.filter(isActionStep);
  const waited = new Map<string, string>();
  for (const { after } of steps)
    if (after) waited.set(key(after), crypto.randomUUID().slice(0, 12));
  const children = steps.map((step) => {
    const child: PlanChildWrite = {
      title: step.title ?? `${step.plugin} ${step.action}`,
      plugin: step.plugin,
      action: step.action,
      input: step.input ?? {},
      askFirst: false,
    };
    if (step.optional) child.optional = true;
    if (step.approval) child.approval = step.approval;
    if (step.requires.length > 0) child.requires = step.requires;
    const id = waited.get(key(step));
    if (id) child.id = id;
    const after = step.after && waited.get(key(step.after));
    if (after) child.after = after;
    return child;
  });
  return { title: description, plan: builder.handle, steps: children };
}

function stepsOf(
  catalog: Catalog,
  readyPlan: ReadyPlanPlugin,
  state: ProjectState,
) {
  const children = readyPlanStep(readyPlan).steps.values();
  return readyPlan.builder.steps.map((declared) => {
    if (!isActionStep(declared))
      return {
        name: declared.title,
        readiness: `you write it yourself and save it as ${declared.kind}`,
      };
    const step = children.next().value;
    if (!step)
      throw new Error(`${readyPlan.builder.handle} is missing an action step`);
    const action = catalog.action(step.plugin, step.action);
    if (!action)
      throw new Error(
        `${readyPlan.builder.handle} names ${step.plugin} ${step.action}`,
      );
    return {
      name: step.optional ? `${action.name} (optional)` : action.name,
      readiness: readinessText(
        readiness(action, state, [step], standingOf(state.plan.steps)),
        (fact) => catalog.factText(fact),
      ),
    };
  });
}

function now(catalog: Catalog, action: Action, state: ProjectState) {
  const ready = readiness(
    action,
    state,
    gatingSteps(action, state.plan.steps),
    standingOf(state.plan.steps),
  );
  return readinessText(ready, (fact) => catalog.factText(fact));
}

function status(
  catalog: Catalog,
  plugin: Plugin,
  state: ProjectState,
): string[] {
  if (isReadyPlan(plugin)) {
    const standing = state.following.includes(plugin)
      ? "It is on the plan."
      : `Next: builder set_plan --plan ${plugin.builder.handle}.`;
    return [
      "Steps:",
      ...stepsOf(catalog, plugin, state).map(
        ({ name, readiness: line }) => `  ${name}: ${line}`,
      ),
      standing,
    ];
  }
  if (!isSpecialist(plugin)) return [];
  return [
    "",
    "Now:",
    ...plugin.actions.map(
      (action) => `  ${action.name}: ${now(catalog, action, state)}`,
    ),
    `Next: builder execute ${plugin.builder.handle} <action>.`,
  ];
}

function noPluginFound(
  asked: { query?: string; plugin?: string },
  plugins: readonly Plugin[],
) {
  const missing =
    asked.plugin !== undefined
      ? `No plugin ${JSON.stringify(asked.plugin)}.`
      : `No plugin matches ${JSON.stringify(asked.query)}.`;
  return [
    missing,
    `Installed: ${plugins.map(({ builder }) => builder.handle).join(", ")}.`,
    "Next: builder discover --plugin <handle>, or carry on without a plugin.",
  ].join("\n");
}

function guidanceOf(
  catalog: Catalog,
  asked: typeof Discover.infer,
  state: ProjectState,
) {
  const [plugin] = foundBy(catalog.plugins, asked);
  if (!plugin) return noPluginFound(asked, catalog.plugins);
  if (asked.action === undefined) {
    const kind =
      plugin.builder.runs === "plan" ? "a ready-made plan" : "a plugin";
    return [
      `${plugin.builder.handle} is ${kind}.`,
      plugin.guidance,
      ...status(catalog, plugin, state),
    ].join("\n");
  }
  const actions = isSpecialist(plugin) ? plugin.actions : [];
  const action = catalog.action(plugin.builder.handle, asked.action);
  if (!action) {
    if (actions.length === 0)
      return `${plugin.builder.handle} has no actions. builder discover --plugin ${plugin.builder.handle} says what it is.`;
    return `${plugin.builder.handle} has no action ${JSON.stringify(asked.action)}. Its actions: ${actions.map((each) => each.action).join(", ")}. Ask again with one of them.`;
  }
  return [
    action.guidance,
    `Now: ${now(catalog, action, state)}.`,
    `Next: builder execute ${action.plugin} ${action.action}.`,
  ].join("\n");
}

function listing(catalog: Catalog, plugin: Plugin, state: ProjectState) {
  const { handle } = plugin.builder;
  if (isSpecialist(plugin)) {
    return [
      `${handle}: ${plugin.description}`,
      ...plugin.actions.map(
        (action) =>
          `  ${action.action}${isSurfaceAction(action) ? " (screen)" : ""}: ${action.when} Now: ${now(catalog, action, state)}.`,
      ),
    ].join("\n");
  }
  const standing = state.following.includes(plugin)
    ? "It is on the plan."
    : `Add it with builder set_plan --plan ${handle}.`;
  return [
    `${handle} (ready-made plan): ${plugin.description} ${standing}`,
    ...stepsOf(catalog, plugin, state).map(
      ({ name, readiness: line }) => `  ${name}: ${line}.`,
    ),
  ].join("\n");
}

function projectValuesText(
  values: ReadonlyMap<string, ValueDeclaration>,
  read: Readonly<Record<string, unknown>>,
) {
  const isSet = (name: string) =>
    read[name] !== null && read[name] !== undefined;
  const unset = [...values.keys()].filter((name) => !isSet(name));
  const lines = [
    "Project values (Builder passes each to the actions that read it):",
    ...[...values]
      .filter(([name]) => isSet(name))
      .map(
        ([name, declared]) =>
          `  ${name}: ${declared.about} ${valueText(read[name], declared, "shown")}`,
      ),
  ];
  if (unset.length > 0) lines.push(`  Not set: ${unset.join(", ")}.`);
  return lines.join("\n");
}

function planLine(steps: readonly { title: string; declined?: unknown }[]) {
  if (steps.length === 0) return "Plan: empty.";
  const count = `${steps.length} ${forCount(steps.length, "step", "steps")}`;
  const declined = steps.filter((step) => step.declined !== undefined);
  return declined.length === 0
    ? `Plan: ${count}.`
    : `Plan: ${count}; the person declined ${declined.map(({ title }) => title).join(", ")}.`;
}

export function discoverFor(
  catalog: Catalog,
  context: DiscoverContext,
  asked: typeof Discover.infer,
) {
  const state: ProjectState = {
    facts: new Set(context.facts),
    personFacts: new Set(context.personFacts),
    asksApprovals: context.asksApprovals,
    skippedFacts: skippedPlanFacts(catalog, context.steps),
    following: readyPlansOf(catalog, context.following),
    plan: { steps: context.steps },
  };
  const found = foundBy(catalog.plugins, asked).filter(
    ({ builder }) =>
      asked.plugin !== undefined ||
      !isTurnedOff(context.plugins, builder.handle),
  );
  if (asked.plugin !== undefined) {
    return [
      guidanceOf(catalog, asked, state),
      ...settingsLines(catalog, context.plugins, asked.plugin),
    ].join("\n\n");
  }
  if (found.length === 0)
    return noPluginFound(
      asked,
      catalog.plugins.filter(
        ({ builder }) => !isTurnedOff(context.plugins, builder.handle),
      ),
    );
  return [
    ...found.map((plugin) => listing(catalog, plugin, state)),
    projectValuesText(catalog.values, context.values),
    planLine(actionSteps(state.plan.steps)),
    "Next: put the work on the plan with builder set_plan.",
  ].join("\n\n");
}
