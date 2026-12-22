import { join } from "node:path";
import {
  guidanceText,
  inputText,
  isActionStep,
  isIncludeStep,
  ReadyPlanBuilder,
  surfacePlacement,
  validateActionInput,
  validateInput,
  validateOutput,
  whenSavedText,
  type DirectorActionBuilder,
  type DirectorPlugin,
  type Fact,
  type FiledVersion,
  type Intent,
  type IsSaved,
  type Json,
  type OpeningProject,
  type ProjectRead,
  type ProjectValues,
  type ReadyPlanDeclared,
  type ReadyPlanStepBuilder,
  type Refused,
  type Removes,
  type Shown,
  type Starter,
  type ValuesCheck,
  type SurfaceActionBuilder,
  type SurfaceStatus,
  type ValueDeclaration,
} from "@corbits-builder/plugin";
import type { ReadyPlanOffer } from "@corbits-builder/schemas/project";
import { type } from "arktype";
import {
  checkFacts,
  declaredCredentials,
  declaredValues,
  factWords,
  loadAssets,
  manifested,
  pluginSettingsOf,
  readPluginFolder,
  startedBy,
  undeclared,
  type CatalogSkill,
  type Declared,
  type Found,
  type Manifested,
  type PluginCredential,
  type PluginPackage,
  type StarterFiles,
} from "./declarations.ts";
import {
  approvalFacts,
  FACTS,
  makes,
  parseFact,
  requiresText,
  resolveFacts,
} from "./facts.ts";
import type { Settings } from "./settings.ts";

export type { CatalogSkill, PluginPackage, StarterFiles };

type Base = {
  description: string;
  // What the coordinator reads, for a project with these values saved.
  guidance: (isSaved: IsSaved) => string;
};
type ActionBase = Base & {
  plugin: string;
  action: string;
  name: string;
  when: string;
  unless: string | undefined;
};

type Validate = (input: unknown) => { ok: true; input: unknown } | Refused;

export type DirectorAction = ActionBase & {
  kind: "director";
  builder: DirectorActionBuilder;
  acceptsInstruction: boolean;
  validate: Validate;
  removes: Removes | undefined;
  workflow: string;
  starter: Starter;
};

export type SurfaceAction = ActionBase & {
  kind: "surface";
  builder: SurfaceActionBuilder;
  state?: (project: ProjectRead) => unknown;
  changesAt?: (project: ProjectRead) => number | undefined;
  status?: (state: unknown) => SurfaceStatus | undefined;
  fromProject?: (input: unknown, project: ProjectRead) => unknown;
  refusal: (input: unknown, project: ProjectValues) => string | undefined;
  /** The input the question keeps, or why the project as it stands cannot open this screen. */
  opens: (
    input: Record<string, unknown>,
    project: OpeningProject,
  ) => { input: Record<string, unknown> } | { refused: string };
  /** Reads an answer, checked against the input of the question it answers when that is given. */
  answer: (
    output: unknown,
    asked?: Record<string, unknown>,
  ) =>
    | {
        ok: true;
        values: Record<string, Json>;
        approves: readonly Shown[];
        settles: boolean;
        declines: boolean;
      }
    | Refused;
  /** True when the surface declares its own on-screen decline/skip outcome. */
  canDecline: boolean;
};

export type Action = DirectorAction | SurfaceAction;

export type IntentAction = {
  plugin: string;
  action: string;
  definition: Intent<unknown>;
  validate: Validate;
};

export type ShownAction = SurfaceAction & {
  state: NonNullable<SurfaceAction["state"]>;
};

export type InstalledDirectorPlugin = Base & {
  label: string;
  builder: DirectorPlugin;
  actions: readonly Action[];
  intents: readonly IntentAction[];
  shown: readonly ShownAction[];
};

export type ReadyPlanPlugin = Base & {
  label: string;
  builder: ReadyPlanBuilder;
};
export type Plugin = InstalledDirectorPlugin | ReadyPlanPlugin;
export type Start = DirectorActionBuilder["start"];

export type Catalog = {
  plugins: readonly Plugin[];
  surfaces: readonly SurfaceAction[];
  intents: readonly IntentAction[];
  shown: readonly ShownAction[];
  actions: readonly Action[];
  action(plugin: string, name: string | undefined): Action | undefined;
  makers(fact: Fact): Action[];
  installed(handle: string): Plugin | undefined;
  factText(fact: Fact): string;
  values: ReadonlyMap<string, ValueDeclaration>;
  // Values a surface writes from the person's answer, which agents must not overwrite.
  protectedValues: ReadonlySet<string>;
  // Each plugin's own check of values the coordinator saves.
  valueChecks: readonly ValuesCheck[];
  credentials: readonly PluginCredential[];
  packages: ReadonlyMap<string, PluginPackage>;
  appStarters: ReadonlyMap<string, StarterFiles>;
  skills: ReadonlyMap<string, CatalogSkill>;
  pluginSettings: ReadonlyMap<string, Settings>;
  // Each installed plugin's version by handle, as its package.json gives it.
  versions: ReadonlyMap<string, string>;
};

export const startsAgent = (
  start: Start,
): start is Exclude<Start, { workflow: string }> => !("workflow" in start);
export const isDirectorPlugin = (
  plugin: Plugin,
): plugin is InstalledDirectorPlugin => plugin.builder.runs === "director";
export const isReadyPlan = (plugin: Plugin): plugin is ReadyPlanPlugin =>
  plugin.builder.runs === "plan";
export const isDirectorAction = (action: Action): action is DirectorAction =>
  action.kind === "director";
export const isSurfaceAction = (action: Action): action is SurfaceAction =>
  action.kind === "surface";

const isShownAction = (action: Action): action is ShownAction =>
  isSurfaceAction(action) && action.state !== undefined;
const actionKey = (plugin: string, action: string) => `${plugin}\0${action}`;
const makersOfActions = (actions: readonly Action[], fact: Fact) =>
  actions.filter((action) =>
    (action.builder.returns ?? []).some((made) => makes(made, fact)),
  );

function indexActions(actions: readonly Action[]) {
  const indexed = new Map<string, Action>();
  for (const action of actions) {
    const key = actionKey(action.plugin, action.action);
    if (!indexed.has(key)) indexed.set(key, action);
  }
  return indexed;
}

const AgentInput = type({ instruction: "string", "[string]": "unknown" });

function lines(
  name: string,
  { when, unless }: { when: string; unless?: string },
  summary: string,
) {
  const out = [`${name}: ${summary}`, `Use it when: ${when}`];
  if (unless !== undefined) out.push(`Not when: ${unless}`);
  return out;
}

/** The values an action reads that its guidance names, without the quiet ones not saved yet. */
const namedReads = (
  reads: readonly string[] = [],
  values: ReadonlyMap<string, ValueDeclaration>,
  isSaved: IsSaved,
) => reads.filter((name) => !values.get(name)?.quiet || isSaved(name));

const requiresLine = (
  requires: readonly (readonly Fact[])[],
  factText: (fact: Fact) => string,
) =>
  requires.length === 0
    ? []
    : [`Requires: ${requiresText(requires, factText)}.`];

const suppliedLine = (reads: readonly string[]) =>
  reads.length === 0
    ? []
    : [
        `Builder gives the agent the project's ${reads.join(", ")}; do not pass ${reads.length === 1 ? "it" : "them"}.`,
      ];

const InputRecord = type("Record<string, unknown>");

type Installing = {
  known: ReadonlySet<Fact>;
  factText: (fact: Fact) => string;
  values: ReadonlyMap<string, ValueDeclaration>;
  starters: ReadonlyMap<string, Starter>;
  protects: Set<string>;
};

type DeclaredSurface = Extract<Declared, { kind: "surface" }>;

function validateSurfaceDefinition(
  name: string,
  { builder, definition: screen }: DeclaredSurface,
  { known, values }: Pick<Installing, "known" | "values">,
) {
  const writes = Object.entries(screen.writes ?? {});
  const unknown = undeclared(
    values,
    writes.map(([value]) => value),
  );
  if (unknown !== undefined)
    throw new Error(
      `${name}'s screen writes ${unknown}, which no plugin declares as a project value`,
    );
  const hidden = writes.find(([value]) => values.get(value)?.private);
  if (hidden !== undefined)
    throw new Error(
      `${name}'s screen writes ${hidden[0]}, which is private, and a screen's answer reaches the coordinator`,
    );
  const returns = builder.returns ?? [];
  const requires = builder.requires ?? [];
  checkFacts(name, [...requires.flat(), ...returns], known, (field) =>
    Object.hasOwn(screen.describe.fields, field),
  );
  if (returns.length > 0 && screen.approves === undefined)
    throw new Error(`${name} returns facts, but its screen approves nothing`);
  if (returns.length === 0 && screen.approves !== undefined)
    throw new Error(
      `${name}'s screen approves, but its manifest returns no facts`,
    );
  for (const part of [
    "state",
    "status",
    "changesAt",
    "fromProject",
    "opens",
    "refuses",
    "settles",
    "declines",
  ] as const) {
    if (screen[part] !== undefined && typeof screen[part] !== "function")
      throw new Error(`${name}'s definition ${part} must be a function`);
  }
  if (screen.changesAt !== undefined && screen.state === undefined)
    throw new Error(`${name}'s definition changesAt needs a state to change`);
  if (screen.fromProject !== undefined && screen.state !== undefined) {
    throw new Error(
      `${name}'s definition fromProject prepares a question, which a screen with a state never asks`,
    );
  }
  return { writes, requires };
}

function installSurface(
  handle: string,
  action: string,
  declared: DeclaredSurface,
  installing: Installing,
): SurfaceAction {
  const { builder, definition: screen } = declared;
  const name = `${handle} ${action}`;
  const { writes, requires } = validateSurfaceDefinition(
    name,
    declared,
    installing,
  );
  for (const [value] of writes) installing.protects.add(value);
  // Placing it refuses a slot, status or decision the host cannot show; the room places it itself.
  surfacePlacement(screen, name);
  const installed: SurfaceAction = {
    kind: "surface",
    plugin: handle,
    action,
    name,
    builder,
    when: screen.describe.when,
    unless: screen.describe.unless,
    description: screen.describe.summary,
    guidance: (isSaved) =>
      [
        guidanceText(
          name,
          screen,
          namedReads(builder.reads, installing.values, isSaved),
          isSaved,
        ),
        ...requiresLine(requires, installing.factText),
      ].join("\n"),
    refusal: (input, project) => {
      const validated = validateInput(name, screen, input, project);
      return validated.ok ? undefined : validated.text;
    },
    opens: (input, project) => {
      if (screen.opens === undefined) return { input };
      const opened = screen.opens(screen.input.assert(input), project);
      return "refused" in opened
        ? { refused: `${name} was not opened: ${opened.refused}` }
        : { input: InputRecord.assert(opened.input) };
    },
    answer: (raw, asked) => {
      const validated = validateOutput(name, screen, raw);
      if (!validated.ok) return validated;
      const unfit =
        asked === undefined
          ? undefined
          : screen.refuses?.(validated.output, screen.input.assert(asked));
      if (unfit !== undefined)
        return { ok: false, refusal: { wrong: [] }, text: unfit };
      const values: Record<string, Json> = {};
      for (const [value, from] of writes) {
        const each = from(validated.output);
        if (each !== undefined) values[value] = each;
      }
      return {
        ok: true,
        values,
        approves: screen.approves?.(validated.output) ?? [],
        settles: screen.settles?.(validated.output) ?? true,
        declines: screen.declines?.(validated.output) ?? false,
      };
    },
    canDecline: screen.declines !== undefined,
  };
  if (screen.state) installed.state = screen.state;
  if (screen.status) installed.status = screen.status;
  if (screen.changesAt) installed.changesAt = screen.changesAt;
  const { fromProject } = screen;
  if (fromProject)
    installed.fromProject = (input, project) =>
      fromProject(screen.input.assert(input), project);
  return installed;
}

function agentAssignment(
  { instruction, ...fields }: typeof AgentInput.infer,
  filing: readonly string[],
  versions: ReadonlyMap<string, FiledVersion>,
  skills: string,
) {
  const named = Object.entries(fields).map(
    ([key, value]) =>
      `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
  );
  const filed = [...versions].map(
    ([kind, { version }]) => `${kind} (version ${version})`,
  );
  const parts = [instruction, named.join("\n")];
  parts.push(
    filed.length === 0
      ? "Nothing is filed in the project yet."
      : `Filed in the project: ${filed.join(", ")}.`,
  );
  for (const kind of filing) {
    parts.push(
      versions.has(kind)
        ? `Write your ${kind} to out/document.md. Its filed version is in .inputs: start from it, as yours replaces it.`
        : `Write your ${kind} to out/document.md.`,
    );
  }
  parts.push(skills.trim());
  return parts.filter((part) => part !== "").join("\n\n");
}

function agentStarter(agent: string, returns: readonly Fact[]): Starter {
  return {
    check: (start) =>
      startsAgent(start) && start.agent === agent
        ? undefined
        : `starts the agent ${agent}`,
    reads: ["instruction"],
    run: async (_start, input, project, skills) => {
      const checked = AgentInput.assert(input);
      const filing = resolveFacts(returns, checked)
        .map(parseFact)
        .flatMap(({ prefix, value, not }) =>
          not === undefined && prefix === "filed" && value !== undefined
            ? [value]
            : [],
        );
      return {
        runs: [
          await project.deploy({
            workflow: agent,
            correlation: agent,
            assignment: ({ versions }) =>
              agentAssignment(checked, filing, versions, skills),
          }),
        ],
        notStarted: [],
      };
    },
  };
}

function installIntent(
  handle: string,
  action: string,
  { builder, definition }: Extract<Declared, { kind: "intent" }>,
  installing: Installing,
): IntentAction {
  const name = `${handle} ${action}`;
  checkFacts(
    name,
    (builder.requires ?? []).flat(),
    installing.known,
    () => false,
  );
  return {
    plugin: handle,
    action,
    definition,
    validate: (raw) => validateActionInput(name, definition, raw),
  };
}

function installDirector(
  director: DirectorPlugin,
  action: string,
  declared: Extract<Declared, { kind: "director" }>,
  installing: Installing,
): DirectorAction {
  const { handle } = director;
  const { builder, definition: workflow } = declared;
  const name = `${handle} ${action}`;
  const { summary, when, unless, fields } = workflow.describe;
  checkFacts(
    name,
    [...(builder.requires ?? []).flat(), ...builder.returns],
    installing.known,
    (field) => Object.hasOwn(fields, field),
  );
  const { start } = builder;
  if (startsAgent(start) && !Object.hasOwn(director.agents, start.agent)) {
    throw new Error(
      `${name} starts the agent ${start.agent}, which ${handle} does not declare`,
    );
  }
  const started = startedBy(start);
  const starter = startsAgent(start)
    ? agentStarter(start.agent, builder.returns)
    : installing.starters.get(start.workflow);
  if (!starter)
    throw new Error(
      `${name} starts ${started}, which is not an installed workflow`,
    );
  const problem = starter.check(start);
  if (problem !== undefined) throw new Error(`${name} start: ${problem}`);
  const unread = starter.reads.find((field) => !Object.hasOwn(fields, field));
  if (unread !== undefined)
    throw new Error(
      `${name} starts ${started}, which reads ${unread}, but its input has no ${unread}`,
    );
  return {
    kind: "director",
    plugin: handle,
    action,
    name,
    builder,
    when,
    unless,
    description: summary,
    acceptsInstruction: Object.hasOwn(fields, "instruction"),
    guidance: (isSaved) =>
      [
        ...lines(name, workflow.describe, summary),
        ...whenSavedText(workflow.describe.whenSaved, isSaved),
        ...requiresLine(builder.requires ?? [], installing.factText),
        ...suppliedLine(namedReads(builder.reads, installing.values, isSaved)),
        inputText(fields, isSaved),
      ].join("\n"),
    validate: (raw) => validateActionInput(name, workflow, raw),
    removes: workflow.describe.says?.removes,
    workflow: started,
    starter,
  };
}

function directorPlugin(
  builder: DirectorPlugin,
  declared: Manifested["actions"],
  about: Manifested["about"],
  installing: Installing,
): InstalledDirectorPlugin {
  const { handle } = builder;
  const installed: Action[] = [];
  const intents: IntentAction[] = [];
  for (const [name, each] of declared) {
    if (each.kind === "intent")
      intents.push(installIntent(handle, name, each, installing));
    else if (each.kind === "surface")
      installed.push(installSurface(handle, name, each, installing));
    else installed.push(installDirector(builder, name, each, installing));
  }
  const shown = installed.filter(isShownAction);
  const actions = installed.filter((action) => !isShownAction(action));
  return {
    builder,
    label: about.label,
    description: about.description,
    actions,
    intents,
    shown,
    guidance: (isSaved) =>
      [
        ...lines(handle, builder, about.description),
        ...actions.flatMap((action) => ["", action.guidance(isSaved)]),
      ].join("\n"),
  };
}

function expandPlanSteps(
  handle: string,
  byHandle: ReadonlyMap<string, ReadyPlanDeclared>,
  visiting: readonly string[] = [],
): ReadyPlanStepBuilder[] {
  if (visiting.includes(handle))
    throw new Error(
      `Ready-made plan include cycle: ${[...visiting, handle].join(" -> ")}`,
    );
  const declared = byHandle.get(handle);
  if (!declared) throw new Error(`Ready-made plan ${handle} is not installed`);
  const nextVisiting = [...visiting, handle];
  return declared.steps.flatMap((step) => {
    if (!isIncludeStep(step)) return [step];
    if (!byHandle.has(step.include))
      throw new Error(
        `Ready-made plan ${handle} includes ${step.include}, which is not an installed plan`,
      );
    return expandPlanSteps(step.include, byHandle, nextVisiting);
  });
}

function readyPlanPlugins(
  manifests: readonly Manifested[],
  known: ReadonlySet<Fact>,
): ReadyPlanPlugin[] {
  const byHandle = new Map<string, ReadyPlanDeclared>();
  for (const { builder } of manifests) {
    for (const plan of builder.plans) {
      if (byHandle.has(plan.handle))
        throw new Error(`Ready-made plan ${plan.handle} is declared twice`);
      byHandle.set(plan.handle, plan);
    }
  }
  return [...byHandle.values()].map((declared): ReadyPlanPlugin => {
    const builder = ReadyPlanBuilder.assert({
      ...declared,
      runs: "plan",
      steps: expandPlanSteps(declared.handle, byHandle),
    });
    checkFacts(
      builder.handle,
      builder.steps
        .filter(isActionStep)
        .flatMap((step) => [...step.requires, ...approvalFacts(step.approval)]),
      known,
      () => false,
    );
    return {
      builder,
      label: builder.description,
      description: builder.description,
      guidance: (isSaved) =>
        [
          ...lines(builder.handle, builder, builder.description),
          "",
          [
            builder.guidance.trim(),
            ...whenSavedText(builder.whenSaved, isSaved),
          ].join(" "),
        ].join("\n"),
    };
  });
}

function checkReadyPlans(
  plugins: readonly Plugin[],
  actions: readonly Action[],
  actionsByKey: ReadonlyMap<string, Action>,
) {
  const goAhead = (fact: Fact) => {
    const makers = makersOfActions(actions, fact);
    return makers.length > 0 && makers.every(isSurfaceAction);
  };
  for (const plugin of plugins) {
    if (!isReadyPlan(plugin)) continue;
    const { builder } = plugin;
    const steps = builder.steps.filter(isActionStep);
    for (const step of steps) {
      if (!actionsByKey.has(actionKey(step.plugin, step.action)))
        throw new Error(
          `${builder.handle} names ${step.plugin} ${step.action}, which is not an installed action`,
        );
      const gate = step.requires.find(goAhead);
      if (gate !== undefined)
        throw new Error(
          `${builder.handle}'s step ${step.plugin} ${step.action} requires ${gate}, which only the person's answer makes true; say it with approval instead`,
        );
    }
    if (builder.takeDown !== undefined) {
      const td = actionsByKey.get(
        actionKey(builder.takeDown.plugin, builder.takeDown.action),
      );
      const named = `${builder.handle} takes down with ${builder.takeDown.plugin} ${builder.takeDown.action}`;
      if (!td || !isDirectorAction(td))
        throw new Error(`${named}, which is not an installed workflow action`);
      if (td.validate({}).ok !== true)
        throw new Error(
          `${named}, which does not start on no input: give each of its fields a default`,
        );
    }
    checkReadyPlanOrder(builder.handle, steps, actionsByKey);
  }
}

function checkReadyPlanOrder(
  handle: string,
  steps: readonly Extract<ReadyPlanStepBuilder, { plugin: string }>[],
  actionsByKey: ReadonlyMap<string, Action>,
) {
  steps.forEach(({ plugin, action, after }, at) => {
    if (
      after &&
      !steps
        .slice(0, at)
        .some(
          (each) =>
            each.plugin === after.plugin && each.action === after.action,
        )
    ) {
      throw new Error(
        `${handle}'s step ${plugin} ${action} waits for ${after.plugin} ${after.action}, which is not an earlier step of the plan`,
      );
    }
  });
  const making = steps.map((step) => ({
    step,
    made: resolveFacts(
      actionsByKey.get(actionKey(step.plugin, step.action))?.builder.returns ??
        [],
      step.input,
    ),
  }));
  for (const { step } of making) {
    if (step.optional) continue;
    for (const fact of step.requires) {
      const makers = making.filter((maker) =>
        maker.made.some((each) => makes(each, fact)),
      );
      const optional = makers.find((maker) => maker.step.optional);
      if (optional && makers.every((maker) => maker.step.optional)) {
        throw new Error(
          `${handle}'s step ${step.plugin} ${step.action} needs ${fact}, which only its optional step ${optional.step.plugin} ${optional.step.action} makes true; declining that step would leave the plan with no way on, so make it required or drop ${fact} from what the step needs`,
        );
      }
    }
  }
}

export const readyPlanOffers = (catalog: Catalog): ReadyPlanOffer[] =>
  catalog.plugins.filter(isReadyPlan).map(({ builder, description }) => {
    const { takeDown, firstRun } = builder;
    const offer: ReadyPlanOffer = {
      handle: builder.handle,
      about: description || builder.when,
      groups: takeDown !== undefined ? ["publish"] : [],
      plugins: [
        ...new Set(
          builder.steps.filter(isActionStep).map(({ plugin }) => plugin),
        ),
      ],
    };
    if (firstRun !== undefined) offer.firstRun = firstRun;
    if (takeDown !== undefined) {
      offer.takeDown = { ...takeDown };
      const action = catalog.action(takeDown.plugin, takeDown.action);
      if (action && isDirectorAction(action) && action.removes)
        offer.takeDown.removes = action.removes;
    }
    return offer;
  });

function assertUniqueHandles(manifests: readonly Manifested[]) {
  const seen = new Map<string, string>();
  for (const { found, builder } of manifests) {
    const first = seen.get(builder.handle);
    if (first !== undefined) {
      throw new Error(
        `Duplicate plugin handle "${builder.handle}" (declared in ${first} and ${found.folder})`,
      );
    }
    seen.set(builder.handle, found.folder);
  }
}

export async function loadCatalog(found: readonly Found[]): Promise<Catalog> {
  const manifests = await Promise.all(found.map(manifested));
  assertUniqueHandles(manifests);
  const values = declaredValues(manifests);
  const protectedValues = new Set<string>();
  const credentials = declaredCredentials(manifests, values);
  const pluginSettings = pluginSettingsOf(manifests);
  const factText = factWords(manifests, FACTS);
  const { starters, packages, appStarters, skills, valueChecks } =
    await loadAssets(manifests);
  const versions = await pluginVersions(manifests);
  const directors = manifests.map(({ builder, about, actions }) =>
    directorPlugin(builder, actions, about, {
      known: FACTS,
      factText,
      values,
      starters,
      protects: protectedValues,
    }),
  );
  const plugins: Plugin[] = [
    ...directors,
    ...readyPlanPlugins(manifests, FACTS),
  ];
  const actions = directors.flatMap(({ actions }) => actions);
  const actionsByKey = indexActions(actions);
  checkReadyPlans(plugins, actions, actionsByKey);
  const pluginsByHandle = new Map<string, Plugin>();
  for (const plugin of plugins) {
    const { handle } = plugin.builder;
    if (pluginsByHandle.has(handle)) {
      throw new Error(
        `Duplicate plugin handle "${handle}": ready-made plan collides with an installed plugin`,
      );
    }
    pluginsByHandle.set(handle, plugin);
  }
  return {
    plugins,
    surfaces: actions.filter(isSurfaceAction),
    intents: directors.flatMap(({ intents }) => intents),
    shown: directors.flatMap(({ shown }) => shown),
    actions,
    action: (plugin, name) =>
      name === undefined
        ? undefined
        : actionsByKey.get(actionKey(plugin, name)),
    makers: (fact) => makersOfActions(actions, fact),
    installed: (handle) => pluginsByHandle.get(handle),
    factText,
    values,
    protectedValues,
    valueChecks,
    credentials,
    packages,
    appStarters,
    skills,
    pluginSettings,
    versions,
  };
}

async function pluginVersions(
  manifests: readonly { found: Found; builder: { handle: string } }[],
): Promise<Map<string, string>> {
  const versions = new Map<string, string>();
  for (const { found, builder } of manifests) {
    if (!(await found.has("package.json"))) continue;
    const { version } = JSON.parse(await found.text("package.json")) as {
      version?: unknown;
    };
    if (typeof version === "string") versions.set(builder.handle, version);
  }
  return versions;
}

export const PLUGINS_FOLDER = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "plugins",
);
export const CATALOG = await loadCatalog(
  await readPluginFolder(PLUGINS_FOLDER),
);
