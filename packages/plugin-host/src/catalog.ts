import { join } from "node:path";
import { type, type Type } from "arktype";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import {
  CHECK_MS,
  WriterDocumentKind,
} from "@corbits-builder/schemas/artifact";
import {
  CheckActionBuilder,
  guidanceText,
  inputText,
  isCheck,
  isScreen,
  isTask,
  isWorkflow,
  ReadyPlanBuilder,
  ReadyPlanManifest,
  ScreenActionBuilder,
  SkillsBuilder,
  SpecialistBuilder,
  TaskActionBuilder,
  declaredRole,
  isProvisioned,
  lookOf,
  notNeededWhileOf,
  validateInput,
  validateOutput,
  validateWorkflowInput,
  WorkflowActionBuilder,
  Role,
  Workspace,
  type AgentBuilder,
  type AppStarter,
  type HttpCredentialDeclaration,
  type CredentialDeclaration,
  type SshCredentialDeclaration,
  type SignIn,
  type FiledVersion,
  type Kept,
  type Starter,
  type Check,
  type Fact,
  type ProjectView,
  type Proof,
  type ModelSetting,
  type OutputBudget,
  placeScreen,
  type Screen,
  type Task,
  type DesignBuilder,
  type ValueDeclaration,
  type ValueType,
  type Workflow,
} from "@corbits-builder/plugin";
import {
  checkMs,
  factFields,
  proofText,
  validateCodeInput,
  validateFields,
} from "./checks.ts";
import {
  approvalFacts,
  makes,
  negated,
  parseFact,
  patternFact,
  resolveFacts,
  templateField,
} from "./facts.ts";
import type { AgentTools } from "@corbits-builder/plugin/tools";
import {
  describeSettings,
  SettingsDeclaration,
  settingsProblems,
  type Settings,
} from "./settings.ts";
import type { Found } from "./folder.ts";
import type {
  Action,
  CheckAction,
  Choice,
  KeptCheck,
  Plugin,
  ReadyPlanPlugin,
  ScreenAction,
  ShownAction,
  SkillPack,
  SpecialistPlugin,
  TaskAction,
  WorkflowAction,
} from "./plugins.ts";
import {
  presentsText,
  checkText,
  modelWrites,
  requiresText,
  screenText,
  suppliedText,
} from "./text.ts";

/** What a host supplies the catalog: all it needs that the plugins themselves cannot say. */
export type Host = {
  // Every fact the host works out from what it stores.
  facts: ReadonlySet<Fact>;
  // The ids of the preferences a screen's answer may set for the project, and a role's assignment
  // may carry.
  preferences: ReadonlySet<string>;
  // The model settings and output budgets of the host's own roles, by name; a plugin's role may
  // name them as well as its plugin's.
  settings: ReadonlyMap<string, ModelSetting>;
  budgets: ReadonlyMap<string, OutputBudget>;
};

type Start = WorkflowActionBuilder["start"];
/** Whether a start block names an agent the plugin declares rather than an installed workflow. */
export const startsAgent = (
  start: Start,
): start is Exclude<Start, { workflow: string }> => !("workflow" in start);

const AgentInput = type({ instruction: "string", "[string]": "unknown" });

const StarterExport = type({
  check: "Function",
  reads: "unknown[]",
  run: "Function",
});

const isStarter = (value: unknown): value is Starter =>
  typeof value !== "function" && StarterExport.allows(value);

// The builder block of whichever kind the manifest says it runs.
const Manifest = type({
  name: "string > 0",
  version: "string > 0",
  "description?": "string",
  builder: SpecialistBuilder.or(ReadyPlanManifest),
});
// A skill pack's manifest, told apart from a plugin's by what it runs before either is checked.
const RunsSkills = type({ builder: { runs: "'skills'" } });
const PackManifest = type({ builder: SkillsBuilder });

/** A starter a plugin declares, with every file of its folder by path there. */
type StarterFiles = AppStarter & {
  files: Readonly<Record<string, string>>;
};

/**
 * What a plugin that drafts designs declares, read: the files a design workspace starts from, each
 * theme's sample design by its id, the looks, and the values that hold its design tokens; and the
 * look whose theme a concept starts from, by the concept's label.
 */
type Design = {
  starter: Readonly<Record<string, string>>;
  themes: ReadonlyMap<string, Readonly<Record<string, string>>>;
  looks: DesignBuilder["looks"];
  tokens: DesignBuilder["tokens"];
  themeOf(label: string): DesignBuilder["looks"][number] | undefined;
};

/** The project value that selects which of the plugins sharing a handle a project uses, by package name. */
export const selectionName = (handle: string) => `plugins.${handle}`;

const NonEmptyPrompt = type("string").narrow(
  (value) => value.trim().length > 0,
);
const PromptVariants = type({ "[string]": NonEmptyPrompt });
type PromptVariants = typeof PromptVariants.infer;
const PromptTarget = type({
  provider: "string > 0",
  model: "string > 0",
});
type PromptTarget = typeof PromptTarget.infer;
const AgentPromptModule = NonEmptyPrompt.or({
  "+": "reject",
  default: NonEmptyPrompt,
  "variants?": PromptVariants,
});
type LoadedAgentPrompt = {
  prompt: string;
  promptVariants?: PromptVariants;
};

// A declared agent as the host builds its workflow package: the prompt's text, the role it plays,
// what its declaration says, its inputs and tools modules' paths in the plugins folder, each skill's files by
// path with SKILL.md first, what the actions
// that start it name: the screens that show its finished work, and the checks the hub runs on the
// saved result before its reply counts as done; the credentials its plugin's tools may use; and
// which of those a run may start without, because a value stands in for it or the hub makes it.
export const AgentPackage = type({
  "+": "reject",
  name: "string > 0",
  prompt: "string > 0",
  "promptVariants?": PromptVariants,
  role: Role,
  skills: { "[string]": { "[string]": "string" } },
  files: WriterDocumentKind.or("null"),
  workspace: Workspace.or("null"),
  inputs: "string | null",
  tools: "string | null",
  fileBeforeDone: "boolean",
  presents: "string | null",
  done: type({
    "+": "reject",
    plugin: "string > 0",
    checks: type("string > 0").array().atLeastLength(1),
  }).or("null"),
  credentials: "string[]",
  optional: "string[]",
});
export type AgentPackage = typeof AgentPackage.infer;

type PluginPackage =
  | { role: string; entry: string }
  | { role: string; agent: AgentPackage };

/**
 * The installed plugins as one project sees them: one plugin per handle, the one its selection names
 * of those that share a handle, else their default.
 */
// A credential name as the installed plugins declare it, with the labels of those that do. It is an
// API key, with the origin it is sent to and how the person may sign in for it, or a server key,
// which has no origin and may be one the hub makes.
export type PluginCredential = (
  | (Pick<HttpCredentialDeclaration, "about" | "origin" | "sends"> & {
      signIn?: SignIn;
    })
  | (Pick<SshCredentialDeclaration, "about" | "sends"> & { provisioned?: true })
) & { name: string; plugins: string[] };

export type Catalog = {
  plugins: readonly Plugin[];
  // The screens an execute call can show.
  screens: readonly ScreenAction[];
  tasks: readonly TaskAction[];
  shown: readonly ShownAction[];
  // Every action of every specialist: started, run or opened with execute.
  actions: readonly Action[];
  action(plugin: string, name: string | undefined): Action | undefined;
  makers(fact: Fact): Action[];
  installed(handle: string): Plugin | undefined;
  // A fact in plain words.
  factText(fact: Fact): string;
  // Every project value by name: each one a plugin declares, and the selection of each handle
  // several plugins share.
  values: ReadonlyMap<string, ValueDeclaration>;
  // Every credential name an installed plugin declares, whichever of a shared handle a project uses.
  credentials: readonly PluginCredential[];
  // Each workflow package a plugin brings, by name, with the name of the role its runs play: its
  // entry's path in the plugins folder, or the agent it declares, which the host builds.
  packages: ReadonlyMap<string, PluginPackage>;
  // Every role the installed plugins declare, whichever of a shared handle a project uses, since a
  // run of any of them may still be live; and one of them by name.
  roles: readonly Role[];
  role(name: string): Role | undefined;
  // Every model setting and output budget a role may name, by name: the host's and each installed
  // plugin's.
  settings: ReadonlyMap<string, ModelSetting>;
  budgets: ReadonlyMap<string, OutputBudget>;
  // The code a first build can start from, by name, with its files, of every installed plugin;
  // and the one a project with code but no recorded starter is taken to have started from.
  appStarters: ReadonlyMap<string, StarterFiles>;
  legacyStarter: { name: string; starter: AppStarter } | undefined;
  // What design workspaces start from and the looks they offer, when a plugin drafts designs.
  design: Design | undefined;
  // Each handle several installed plugins share, with the one this catalog uses.
  choices: readonly Choice[];
  // The settings each plugin with settings declares, by handle; a handle with none is always on.
  pluginSettings: ReadonlyMap<string, Settings>;
  // The catalog as a project with these values sees it; only the selection values are read.
  select(values: Readonly<Record<string, unknown>>): Catalog;
};

const isShownAction = (action: Action): action is ShownAction =>
  isScreenAction(action) && action.state !== undefined;

export const isSpecialist = (plugin: Plugin): plugin is SpecialistPlugin =>
  plugin.builder.runs === "specialist";
export const isReadyPlan = (plugin: Plugin): plugin is ReadyPlanPlugin =>
  plugin.builder.runs === "plan";
export const isWorkflowAction = (action: Action): action is WorkflowAction =>
  action.kind === "workflow";
export const isScreenAction = (action: Action): action is ScreenAction =>
  action.kind === "screen";
export const isCheckAction = (action: Action): action is CheckAction =>
  action.kind === "check";

/** Whether a role's agent gets the hub's document tools, which is where report_values lives. */
export const hasDocumentTools = (role: Pick<Role, "tools">) =>
  role.tools.includes("read_artifact") ||
  role.tools.includes("write_artifact") ||
  role.tools.includes("report_values");

/** Resolves an agent's system prompt by provider/model, model, provider, then default. */
export function resolveAgentPrompt(
  defaultPrompt: string,
  variants: PromptVariants | undefined,
  target: PromptTarget,
): string {
  if (variants === undefined) return defaultPrompt;
  const keys = [
    `${target.provider}/${target.model}`,
    target.model,
    target.provider,
  ];
  for (const key of keys) {
    if (Object.hasOwn(variants, key)) {
      const matched = variants[key];
      if (matched !== undefined) return matched;
    }
  }
  return defaultPrompt;
}

const lines = (
  name: string,
  { when, unless }: { when: string; unless: string },
  summary: string,
) => [`${name}: ${summary}`, `Use it when: ${when}`, `Not when: ${unless}`];

// An action as its folder and manifest entry declare it: its kind, its entry checked against that
// kind's builder, its definition and, for a screen, the data it ships.
type Declared =
  | {
      kind: "screen";
      builder: ScreenActionBuilder;
      definition: Screen<unknown, unknown, unknown, unknown>;
      data: unknown;
    }
  | {
      kind: "workflow";
      builder: WorkflowActionBuilder;
      definition: Workflow<unknown>;
    }
  | { kind: "check"; builder: CheckActionBuilder; definition: Check<unknown> }
  | {
      kind: "task";
      builder: TaskActionBuilder;
      definition: Task<unknown>;
    };

type Manifested = Awaited<ReturnType<typeof manifested>>;

type Installing = {
  // Every fact the host works out or a check makes.
  known: ReadonlySet<Fact>;
  factText: (fact: Fact) => string;
  packs: readonly SkillPack[];
  values: ReadonlyMap<string, ValueDeclaration>;
  preferences: ReadonlySet<string>;
  starters: ReadonlyMap<string, Starter>;
};

// The value names that no plugin declares, of those an action names.
const undeclared = (
  values: ReadonlyMap<string, ValueDeclaration>,
  named: readonly string[],
) => named.find((name) => !values.has(name));

// A namespace and a name, such as "brand.guidelines".
const VALUE_NAME = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

const sameSends = (
  a: CredentialDeclaration["sends"],
  b: CredentialDeclaration["sends"],
) => {
  if (typeof a === "string" || typeof b === "string") return a === b;
  return a.header === b.header && a.prefix === b.prefix;
};

/**
 * Whether a run of the role is offered report_values: it has the document tools, and an action that
 * starts it saves project values a model may hold. A role whose actions save only private values,
 * which its tools save, is not offered it.
 */
export function offersReportValues(
  catalog: Pick<Catalog, "actions" | "packages" | "role" | "values">,
  role: string,
) {
  const declared = catalog.role(role);
  return (
    declared !== undefined &&
    hasDocumentTools(declared) &&
    catalog.actions
      .filter(isWorkflowAction)
      .some(
        (action) =>
          catalog.packages.get(action.workflow)?.role === role &&
          modelWrites(catalog.values, action.builder.writes).length > 0,
      )
  );
}

// The plugin a folder holds, refused with the folder and field when its manifest is wrong.
function manifestOf(found: Found) {
  const manifest = Manifest(found.manifest);
  if (manifest instanceof type.errors)
    throw new Error(
      `plugins/${found.folder}/package.json: ${manifest.summary}`,
    );
  const { name, builder, description = "" } = manifest;
  let label = description;
  if (description === "") label = name;
  return { found, builder, about: { package: name, label, description } };
}

function packOf(found: Found) {
  const manifest = PackManifest(found.manifest);
  if (manifest instanceof type.errors)
    throw new Error(
      `plugins/${found.folder}/package.json: ${manifest.summary}`,
    );
  return { found, builder: manifest.builder };
}

/**
 * The files of an action's folder, by their paths in its plugin: the definition every action has,
 * the view that shows a screen to the person, and data a screen ships.
 */
const actionFiles = (action: string) => ({
  definition: `./src/${action}/definition.ts`,
  view: `./src/${action}/view.tsx`,
  data: `./src/${action}/data.json`,
});

// An agent's prompt is a markdown file's text, or a module's default export.
const isText = (prompt: string) => prompt.endsWith(".md");

/**
 * The files a manifest leads to: the modules the catalog imports, the texts it reads, the folders
 * it lays out, and which of its actions' files, package entries, agents' inputs and tools modules
 * and settings module are there.
 */
export async function manifestFiles(found: Found) {
  if (RunsSkills.allows(found.manifest))
    return {
      modules: [],
      texts: [],
      folders: [packOf(found).builder.skills],
      present: [],
    };
  const { builder } = manifestOf(found);
  if (builder.runs !== "specialist")
    return {
      modules: [builder.steps].filter((steps) => typeof steps === "string"),
      texts: [builder.guidance],
      folders: [],
      present: [],
    };
  const files = Object.keys(builder.actions).flatMap((action) => {
    const { definition, view, data } = actionFiles(action);
    return [definition, view, data];
  });
  const agents = Object.values(builder.agents);
  const inputs = agents
    .map(({ inputs }) => inputs)
    .filter((inputs) => inputs !== undefined);
  const tools = agents
    .map(({ tools }) => tools)
    .filter((tools) => tools !== undefined);
  const entries = [
    ...Object.values(builder.packages).map(({ entry }) => entry),
    ...inputs,
    ...tools,
    ...settingsModule(builder),
  ];
  const prompts = agents.map(({ prompt }) => prompt);
  const paths = [...files, ...entries];
  const held = await Promise.all(paths.map((path) => found.has(path)));
  const present = paths.filter((_, index) => held[index]);
  return {
    // A view is the interface's to bundle, never the hub's; a package entry is built on its own.
    modules: [
      ...present.filter(
        (path) => files.includes(path) && !path.endsWith(".tsx"),
      ),
      ...Object.values(builder.starters ?? {}),
      ...prompts.filter((prompt) => !isText(prompt)),
      ...agents
        .map(({ workspace }) => workspace)
        .filter((workspace) => workspace !== undefined),
      // An inputs module the plugin's folder does not hold is never imported, as the catalog
      // refuses it before it loads it.
      ...inputs.filter((path) => present.includes(path)),
      ...tools,
      // Like an inputs module, a settings module outside the folder is refused before import.
      ...settingsModule(builder).filter((path) => present.includes(path)),
    ],
    texts: prompts.filter(isText),
    folders: [
      ...agents
        .map(({ skills }) => skills)
        .filter((skills) => skills !== undefined),
      ...Object.values(builder.appStarters ?? {}).map(({ folder }) => folder),
      ...[builder.design?.starter, builder.design?.themes].filter(
        (folder) => folder !== undefined,
      ),
    ],
    present,
  };
}

// An action with a view is shown to the person; one with check proofs, or whose definition is a
// check's, is a check; any other starts work.
async function declaredAction(
  found: Found,
  handle: string,
  action: string,
  entry: object,
): Promise<Declared> {
  const name = `${handle} ${action}`;
  const files = actionFiles(action);
  const where = `plugins/${found.folder}/package.json: ${name}`;
  if (!(await found.has(files.definition)))
    throw new Error(`${where} has no ${files.definition}`);
  const definition = await found.module(files.definition);
  const shipsData = await found.has(files.data);
  if (await found.has(files.view)) {
    const builder = ScreenActionBuilder(entry);
    if (builder instanceof type.errors)
      throw new Error(
        `${where} is a screen, as its ${files.view} says: ${builder.summary}`,
      );
    if (!isScreen(definition))
      throw new Error(
        `${name}'s ${files.definition} has no screen as its default export`,
      );
    if (!shipsData)
      return { kind: "screen", builder, definition, data: undefined };
    if (!definition.data)
      throw new Error(
        `${name} ships ${files.data}, but its definition declares no data schema`,
      );
    const data = definition.data.assert(await found.module(files.data));
    return { kind: "screen", builder, definition, data };
  }
  if (shipsData)
    throw new Error(
      `${name} ships ${files.data}, which only a screen, with a view, reads`,
    );
  if (isTask(definition)) {
    const builder = TaskActionBuilder(entry);
    if (builder instanceof type.errors)
      throw new Error(`${where} is a task: ${builder.summary}`);
    return { kind: "task", builder, definition };
  }
  if ("all" in entry || "any" in entry || isCheck(definition)) {
    const builder = CheckActionBuilder(entry);
    if (builder instanceof type.errors)
      throw new Error(`${where} is a check: ${builder.summary}`);
    if (!isCheck(definition))
      throw new Error(
        `${name}'s ${files.definition} has no check as its default export`,
      );
    return { kind: "check", builder, definition };
  }
  const builder = WorkflowActionBuilder(entry);
  if (builder instanceof type.errors)
    throw new Error(
      `${where} starts work, having no view and no check proofs: ${builder.summary}`,
    );
  if (!isWorkflow(definition))
    throw new Error(
      `${name}'s ${files.definition} has no workflow action as its default export`,
    );
  return { kind: "workflow", builder, definition };
}

// A plugin's manifest, with each of a specialist's actions as its folder declares it.
async function manifested(found: Found) {
  const { builder, about } = manifestOf(found);
  const actions = new Map<string, Declared>();
  let settings: Settings | undefined;
  if (builder.runs === "specialist") {
    for (const [action, entry] of Object.entries(builder.actions))
      actions.set(
        action,
        await declaredAction(found, builder.handle, action, entry),
      );
    for (const [provider, declaration] of Object.entries(builder.credentials))
      if (
        "screen" in declaration &&
        actions.get(declaration.screen)?.kind !== "screen"
      )
        throw new Error(
          `${builder.handle}'s credential ${provider} shows its form on ${declaration.screen}, which is not a screen of ${builder.handle}`,
        );
    checkProvisions(builder, actions);
    settings = await declaredSettings(found, builder, about.label);
  }
  return { found, builder, about, actions, settings };
}

// The settings a specialist's module declares, checked: a wrong one stops the catalog loading.
async function declaredSettings(
  found: Found,
  builder: SpecialistBuilder,
  label: string,
): Promise<Settings | undefined> {
  const path = builder.pluginSettings;
  if (path === undefined) {
    if (!builder.toggleable) return undefined;
    return { title: label || builder.handle, enabled: true, fields: {} };
  }
  const where = `plugins/${found.folder}/package.json: ${builder.handle}'s pluginSettings ${path}`;
  if (!(await found.has(path)))
    throw new Error(`${where} is not a file inside its folder`);
  const settings = SettingsDeclaration(await found.module(path));
  if (settings instanceof type.errors)
    throw new Error(
      `${where} has no defineSettings default export: ${settings.summary}`,
    );
  const problems = settingsProblems(settings);
  if (problems.length > 0) throw new Error(`${where}: ${problems.join("; ")}`);
  return settings;
}

// Settings by handle; plugins sharing a handle must declare the same settings.
function pluginSettingsOf(manifests: readonly Manifested[]) {
  const byHandle = new Map<string, Settings>();
  const declared = new Map<string, string>();
  for (const { builder, about, settings } of manifests) {
    if (builder.runs !== "specialist") continue;
    let described = "no settings";
    if (settings)
      described = JSON.stringify(describeSettings(builder.handle, settings));
    const other = declared.get(builder.handle);
    if (other !== undefined && other !== described)
      throw new Error(
        `${about.package} declares settings for ${builder.handle} unlike another plugin with that handle`,
      );
    declared.set(builder.handle, described);
    if (settings) byHandle.set(builder.handle, settings);
  }
  return byHandle;
}

// Execute opens one screen for every held-back step, so a second would leave which one to chance.
function checkHeldBackScreen(plugins: readonly Plugin[]) {
  const names = plugins
    .filter(isSpecialist)
    .flatMap(({ actions }) => actions)
    .filter(isScreenAction)
    .filter(({ heldBack }) => heldBack)
    .map(({ name }) => name);
  if (names.length > 1)
    throw new Error(
      `${names.join(" and ")} each declare heldBack; at most one screen may`,
    );
}

function settingsModule(builder: SpecialistBuilder) {
  if (builder.pluginSettings === undefined) return [];
  return [builder.pluginSettings];
}

// Only a run of its plugin makes a provisioned credential. So an action may provision only its
// plugin's provisioned credentials, and each of those needs an action that provisions it. Otherwise
// nothing could make it, and every action that needs it would be refused for good.
function checkProvisions(
  builder: SpecialistBuilder,
  actions: ReadonlyMap<string, Declared>,
) {
  const provisioning = [...actions].flatMap(([action, declared]) =>
    declared.kind === "workflow"
      ? (declared.builder.provisions ?? []).map((name) => ({ action, name }))
      : [],
  );
  for (const { action, name } of provisioning) {
    const declaration = builder.credentials[name];
    if (declaration === undefined || !isProvisioned(declaration))
      throw new Error(
        `${builder.handle} ${action} provisions ${name}, which ${builder.handle} does not declare as a provisioned credential`,
      );
  }
  for (const [name, declaration] of Object.entries(builder.credentials))
    if (
      isProvisioned(declaration) &&
      !provisioning.some((each) => each.name === name)
    )
      throw new Error(
        `${builder.handle}'s credential ${name} is provisioned, but no action of ${builder.handle} provisions it`,
      );
}

// A template the host fills, or one a check returns, such as "live:{address}".
function knownTemplate(fact: Fact, known: ReadonlySet<Fact>) {
  const { prefix, value } = parseFact(fact);
  return (
    (value !== undefined && (prefix === "filed" || prefix === "approved")) ||
    [...known].some((made) => makes(made, fact))
  );
}

// Refuses a fact that is neither one the host works out or a check makes, or its negation, nor a
// known template on a field the plugin takes.
function checkFacts(
  name: string,
  facts: readonly Fact[],
  known: ReadonlySet<Fact>,
  takes: (field: string) => boolean,
) {
  const unknown = facts.find((fact) => {
    const field = templateField(fact);
    if (field === undefined) return !known.has(negated(fact) ?? fact);
    return !takes(field) || !knownTemplate(fact, known);
  });
  if (unknown !== undefined)
    throw new Error(
      `${name} names ${unknown}, which is not a fact Builder knows`,
    );
}

// Each fact a check returns, by the name of the check that makes it true.
function checkMade(manifests: readonly Manifested[]) {
  const made = new Map<Fact, string>();
  for (const { builder, actions } of manifests)
    for (const [action, declared] of actions)
      if (declared.kind === "check")
        for (const fact of declared.builder.returns)
          made.set(fact, `${builder.handle} ${action}`);
  return made;
}

// Each fact in the words of the one plugin that describes it. Every fact the host works out has
// words, except a fact about one kind of document, which reads well enough from the kind; a fact a
// check makes that no plugin describes reads as that check passing.
function factWords(
  manifests: readonly Manifested[],
  host: ReadonlySet<Fact>,
  made: ReadonlyMap<Fact, string>,
) {
  const known = new Set([...host, ...made.keys()]);
  const words = new Map<Fact, { handle: string; text: string }>();
  for (const { builder } of manifests)
    for (const [fact, text] of Object.entries(builder.facts ?? {})) {
      if (!known.has(negated(fact) ?? fact))
        throw new Error(
          `${builder.handle} describes ${fact}, which is not a fact Builder knows`,
        );
      const other = words.get(fact);
      if (other)
        throw new Error(
          `${builder.handle} describes ${fact}, which ${other.handle} describes too`,
        );
      words.set(fact, { handle: builder.handle, text });
    }
  for (const fact of host)
    if (!patternFact(fact) && !words.has(fact))
      throw new Error(`Builder works out ${fact}, but no plugin describes it`);
  return (fact: Fact): string => {
    const described = words.get(fact)?.text;
    if (described !== undefined) return described;
    const field = templateField(fact);
    const pattern = patternFact(fact);
    const maker = [...made].find(([returned]) => makes(returned, fact));
    if (maker !== undefined) {
      if (field === undefined) return `the ${maker[1]} check passed`;
      return `the ${maker[1]} check passed for each ${field} given`;
    }
    if (field !== undefined) {
      if (parseFact(fact).prefix === "filed")
        return `each document named in ${field} is filed`;
      return `the person approved each document named in ${field}`;
    }
    if (pattern !== undefined) {
      if (pattern.state === "filed")
        return `the ${pattern.kind} document is filed`;
      return `the person approved a version of the ${pattern.kind} document, or leaves approvals to you`;
    }
    // Legacy stored plan steps can carry non-slug approval kinds such as "product-requirements".
    const parsed = parseFact(fact);
    if (
      parsed.not === undefined &&
      parsed.prefix === "approved" &&
      parsed.value !== undefined &&
      parsed.value.length > 0
    ) {
      return `the person approved a version of the ${parsed.value} document, or leaves approvals to you`;
    }
    throw new Error(`No plugin describes ${fact}`);
  };
}

// Each handle several plugins share, with its default, the one that says so; exactly one must.
function sharedHandles<
  Each extends { builder: { handle: string; default?: true } },
>(all: readonly Each[], packageOf: (each: Each) => string) {
  const byHandle = new Map<string, Each[]>();
  for (const each of all) {
    const { handle } = each.builder;
    byHandle.set(handle, [...(byHandle.get(handle) ?? []), each]);
  }
  return [...byHandle].flatMap(([handle, sharing]) => {
    if (sharing.length === 1) return [];
    const defaults = sharing.filter(({ builder }) => builder.default);
    const [preset] = defaults;
    if (preset === undefined || defaults.length > 1)
      throw new Error(
        `${handle} is installed by ${sharing.map(packageOf).join(", ")}; exactly one of them must say "default": true in its builder block`,
      );
    return [{ handle, preset, sharing }];
  });
}

// Why a value's pattern or style is wrong, or undefined when it is right: a pattern is a regular
// expression, and only text has one or lives in the design's styles, one value to a token.
function valueProblem(
  value: ValueDeclaration,
  tokens: ReadonlyMap<string, string>,
) {
  const text = value.type === "text";
  if (value.pattern !== undefined) {
    if (!text) return "has a pattern, which only a text value takes";
    try {
      new RegExp(value.pattern);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return `has a pattern that is not a regular expression: ${error.message}`;
    }
  }
  if (value.style === undefined) return undefined;
  if (!text) return "lives in the design's styles, where only text can";
  const other = tokens.get(value.style.token);
  if (other === undefined) return undefined;
  return `lives in the design's ${value.style.token} token, as ${other} does`;
}

// Every project value by name: the selection of each handle several plugins share, then each a
// plugin declares. A value is declared once, so its words and type never disagree; any number of
// actions may read it.
function declaredValues(manifests: readonly Manifested[]) {
  const values = new Map<string, ValueDeclaration>();
  for (const { handle, preset, sharing } of sharedHandles(
    manifests,
    ({ about }) => about.package,
  ))
    values.set(selectionName(handle), {
      about: `Which ${handle} plugin this project uses, by package name: ${sharing.map(({ about }) => about.package).join(" or ")}. Without one it uses ${preset.about.package}.`,
      type: "text",
    });
  const owners = new Map<string, string>();
  const tokens = new Map<string, string>();
  for (const { builder } of manifests)
    for (const [name, value] of Object.entries(builder.values ?? {})) {
      if (!VALUE_NAME.test(name))
        throw new Error(
          `${builder.handle} declares ${name}, which is not a namespaced value name such as brand.guidelines`,
        );
      if (values.has(name))
        throw new Error(
          `${builder.handle} declares ${name}, which ${owners.get(name) ?? "Builder"} declares too`,
        );
      const problem = valueProblem(value, tokens);
      if (problem !== undefined)
        throw new Error(`${builder.handle} declares ${name}, which ${problem}`);
      if (value.style) tokens.set(value.style.token, name);
      values.set(name, value);
      owners.set(name, builder.handle);
    }
  for (const { builder, actions } of manifests)
    for (const [action, declared] of actions) {
      if (declared.kind === "check") continue;
      // A task runs on a person's click, so it saves only its own plugin's values.
      if (declared.kind === "task") {
        const foreign = declared.definition.writes.find(
          (name) =>
            owners.get(name) !== builder.handle || values.get(name)?.style,
        );
        if (foreign !== undefined)
          throw new Error(
            `${builder.handle} ${action} writes ${foreign}, which ${builder.handle} does not declare as a project value kept in the project's store`,
          );
        continue;
      }
      const unknown = undeclared(values, declared.builder.reads ?? []);
      if (unknown !== undefined)
        throw new Error(
          `${builder.handle} ${action} names ${unknown}, which no plugin declares as a project value`,
        );
      // A run saves only into the project's plain store, never into the design's styles.
      if (declared.kind !== "workflow") continue;
      const unwritable = declared.builder.writes?.find(
        (name) => !owners.has(name) || values.get(name)?.style,
      );
      if (unwritable !== undefined)
        throw new Error(
          `${builder.handle} ${action} writes ${unwritable}, which no plugin declares as a project value kept in the project's store`,
        );
    }
  return values;
}

// How a credential is obtained besides its form: by signing in, by the hub making it, or neither.
// Plugins that share a name must agree on it, or one could sign in where another takes a pasted
// key.
const obtained = (declaration: CredentialDeclaration) => {
  let signIn: SignIn | undefined;
  if ("signIn" in declaration) signIn = declaration.signIn;
  return JSON.stringify({
    signIn,
    provisioned: isProvisioned(declaration),
  });
};

function credentialOrigin(
  credential: CredentialDeclaration | PluginCredential,
) {
  if ("origin" in credential) return credential.origin;
  return undefined;
}

function pluginCredential(
  name: string,
  declaration: CredentialDeclaration,
  plugin: string,
): PluginCredential {
  const common = { name, about: declaration.about, plugins: [plugin] };
  if ("origin" in declaration) {
    const credential: PluginCredential = {
      ...common,
      origin: declaration.origin,
      sends: declaration.sends,
    };
    if ("signIn" in declaration && declaration.signIn)
      credential.signIn = declaration.signIn;
    return credential;
  }
  const credential: PluginCredential = { ...common, sends: "ssh" };
  if (isProvisioned(declaration)) credential.provisioned = true;
  return credential;
}

// Each credential name the installed plugins declare, with the labels of the plugins that declare
// it. Plugins share a name only as one key, sent to one origin in one way and obtained the same
// way, because a person saves it once for all of them.
function declaredCredentials(
  manifests: readonly Manifested[],
  values: ReadonlyMap<string, ValueDeclaration>,
) {
  const credentials = new Map<string, PluginCredential>();
  const firsts = new Map<string, { package: string; obtained: string }>();
  for (const { builder, about } of manifests) {
    if (builder.runs !== "specialist") continue;
    // A plugin is named to a person by its own agent, as the page names it while it works.
    const named =
      builder.roles.find((role) => role.name === builder.handle)?.label ??
      builder.handle;
    for (const [name, declaration] of Object.entries(builder.credentials)) {
      const notNeededWhile = notNeededWhileOf(declaration);
      if (notNeededWhile !== undefined && !values.has(notNeededWhile))
        throw new Error(
          `${about.package}'s credential ${name} is not needed while ${notNeededWhile} is set, but no plugin declares ${notNeededWhile} as a project value`,
        );
      const earlier = credentials.get(name);
      const first = firsts.get(name);
      if (!earlier) {
        credentials.set(name, pluginCredential(name, declaration, named));
        firsts.set(name, {
          package: about.package,
          obtained: obtained(declaration),
        });
        continue;
      }
      if (
        credentialOrigin(earlier) !== credentialOrigin(declaration) ||
        !sameSends(earlier.sends, declaration.sends)
      )
        throw new Error(
          `${about.package} and ${first?.package} both declare the credential ${name}, sent to a different origin or a different way`,
        );
      if (first?.obtained !== obtained(declaration))
        throw new Error(
          `${about.package} and ${first?.package} both declare the credential ${name}, had a different way: by signing in, made by the hub, or given on a form`,
        );
      earlier.plugins.push(named);
    }
  }
  return [...credentials.values()];
}

// What a screen's answer saves, by project value; a value its answer leaves out is not saved.
function savedValues<Output, Saved>(
  writes: readonly (readonly [string, (output: Output) => Saved | undefined])[],
  output: Output,
) {
  const saved: Record<string, Saved> = {};
  for (const [value, from] of writes) {
    const each = from(output);
    if (each !== undefined) saved[value] = each;
  }
  return saved;
}

// The guidance line on what an action requires, or none.
function requiresLine(
  requires: readonly (readonly Fact[])[],
  factText: (fact: Fact) => string,
) {
  if (requires.length === 0) return [];
  return [`Requires: ${requiresText(requires, factText)}.`];
}

function installScreen(
  handle: string,
  action: string,
  { builder, definition: screen, data }: Extract<Declared, { kind: "screen" }>,
  {
    known,
    values,
    preferences,
    factText,
  }: Pick<Installing, "known" | "values" | "preferences" | "factText">,
): ScreenAction {
  const name = `${handle} ${action}`;
  const writes = Object.entries(screen.writes ?? {});
  const unknown = undeclared(
    values,
    writes.map(([value]) => value),
  );
  if (unknown !== undefined)
    throw new Error(
      `${name}'s screen writes ${unknown}, which no plugin declares as a project value`,
    );
  // A screen's answer is the coordinator's result, so a private value it saved would reach the
  // model.
  const hidden = writes.find(([value]) => values.get(value)?.private);
  if (hidden !== undefined)
    throw new Error(
      `${name}'s screen writes ${hidden[0]}, which is private, and a screen's answer reaches the coordinator`,
    );
  const prefers = Object.entries(screen.prefers ?? {});
  const unpreferred = prefers.find(([id]) => !preferences.has(id))?.[0];
  if (unpreferred !== undefined)
    throw new Error(
      `${name}'s screen prefers ${unpreferred}, which is not a preference Builder knows`,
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
    "changesAt",
    "fromProject",
    "settles",
    "declines",
  ] as const)
    if (screen[part] !== undefined && typeof screen[part] !== "function")
      throw new Error(`${name}'s definition ${part} must be a function`);
  if (screen.changesAt !== undefined && screen.state === undefined)
    throw new Error(`${name}'s definition changesAt needs a state to change`);
  const { entries } = placeScreen(name, screen);
  if (screen.fromProject !== undefined && screen.state !== undefined)
    throw new Error(
      `${name}'s definition fromProject prepares a question, which a screen with a state never asks`,
    );
  const installed: ScreenAction = {
    kind: "screen",
    plugin: handle,
    action,
    name,
    builder,
    entries,
    when: screen.describe.when,
    unless: screen.describe.unless,
    description: screen.describe.summary,
    guidance: [
      guidanceText(name, screen, builder.reads ?? []),
      ...requiresLine(requires, factText),
      screenText(handle, action),
    ].join("\n"),
    refusal(input, project) {
      const validated = validateInput(name, screen, input, data, project);
      if (validated.ok) return undefined;
      return validated.text;
    },
    heldBack: screen.heldBack === true,
    answer(raw, shown) {
      const validated = validateOutput(name, screen, raw);
      if (!validated.ok) return validated;
      let cancels: readonly string[] = [];
      if (screen.cancels)
        cancels = screen.cancels(validated.output, screen.input.assert(shown));
      return {
        ok: true,
        values: savedValues(writes, validated.output),
        preferences: Object.fromEntries(
          prefers.map(([id, from]) => [id, from(validated.output)]),
        ),
        approves: screen.approves?.(validated.output) ?? [],
        cancels,
        settles: screen.settles?.(validated.output) ?? true,
        declines: screen.declines?.(validated.output) ?? false,
      };
    },
    returns: (input) => resolveFacts(returns, input),
  };
  if (screen.state) installed.state = screen.state;
  if (screen.changesAt) installed.changesAt = screen.changesAt;
  const { fromProject } = screen;
  if (fromProject)
    installed.fromProject = (input, project) =>
      fromProject(screen.input.assert(input), project);
  return installed;
}

function installTask(
  handle: string,
  action: string,
  { builder, definition: task }: Extract<Declared, { kind: "task" }>,
  { known }: Pick<Installing, "known">,
): TaskAction {
  const name = `${handle} ${action}`;
  checkFacts(name, (builder.requires ?? []).flat(), known, () => false);
  return {
    kind: "task",
    plugin: handle,
    action,
    name,
    builder,
    definition: task,
    validate: (raw) => validateWorkflowInput(name, task, raw),
  };
}

// What a check proves and how: its ready-made checks, or its definition's own code, and the input
// it takes. A ready-made check takes the fields its addresses and its facts name, each as text; its
// own code takes what its schema does.
function checkProof(
  name: string,
  builder: CheckActionBuilder,
  definition: Check<unknown>,
  known: ReadonlySet<Fact>,
) {
  const facts = [...(builder.requires ?? []).flat(), ...builder.returns];
  const { summary } = definition.describe;
  const { run, input } = definition;
  const proofs = builder.all ?? builder.any;
  if (proofs === undefined) {
    if (run === undefined || summary === undefined)
      throw new Error(
        `${name} declares no proofs in its manifest, so its definition needs a summary and a run of its own`,
      );
    checkFacts(name, facts, known, () => true);
    let takes = "It takes no input.";
    if (input) takes = `Input: ${input.expression}`;
    return {
      description: summary,
      input: takes,
      validate: (raw: unknown) => validateCodeInput(name, definition, raw),
      run: async (view: ProjectView, given: unknown) => run(view, given),
      ms: CHECK_MS,
    };
  }
  if (run !== undefined || summary !== undefined)
    throw new Error(
      `${name} declares proofs in its manifest, which say what it proves, so its definition has no summary or run of its own`,
    );
  let proof: Proof = { any: proofs };
  if (builder.all) proof = { all: proofs };
  const fields = [...new Set(factFields(facts))];
  checkFacts(name, facts, known, (field) => fields.includes(field));
  let takes = "It takes no input.";
  if (fields.length > 0) takes = `Input: ${fields.join(", ")}, each as text.`;
  return {
    description: `Proves ${proofText(proof)}.`,
    input: takes,
    validate: (raw: unknown) => validateFields(name, fields, raw),
    run: async (view: ProjectView) => view.check(proof),
    ms: checkMs(proof),
  };
}

// The values whose content a proof's evidence prints: one it compares, and one whose commands it
// runs.
function shownValues(proof: Proof): string[] {
  if ("all" in proof) return proof.all.flatMap(shownValues);
  if ("any" in proof) return proof.any.flatMap(shownValues);
  if ("not" in proof) return shownValues(proof.not);
  if ("value" in proof && typeof proof.value !== "string")
    return [proof.value.name];
  if ("command" in proof && "value" in proof.command)
    return [proof.command.value];
  return [];
}

function installCheck(
  handle: string,
  action: string,
  { builder, definition }: Extract<Declared, { kind: "check" }>,
  {
    known,
    factText,
    values,
  }: Pick<Installing, "known" | "factText" | "values">,
): CheckAction {
  const name = `${handle} ${action}`;
  const shown = [...(builder.all ?? builder.any ?? [])]
    .flatMap(shownValues)
    .find((value) => values.get(value)?.private);
  if (shown !== undefined)
    throw new Error(
      `${name} proves what ${shown} holds, which is private, and a check's evidence reaches the models that read it`,
    );
  const { description, input, validate, run, ms } = checkProof(
    name,
    builder,
    definition,
    known,
  );
  return {
    kind: "check",
    plugin: handle,
    action,
    name,
    builder,
    when: definition.describe.when,
    unless: definition.describe.unless,
    description,
    guidance: checkText(name, description, definition.describe, builder.speed, {
      requires: requiresText(builder.requires ?? [], factText),
      input,
    }),
    validate,
    run,
    ms,
    returns: (given) => resolveFacts(builder.returns, given),
  };
}

// The finished work's line about the screens that show it, each with when it fits.
function presentsOf(
  name: string,
  handle: string,
  actions: Manifested["actions"],
  presents: readonly string[] | undefined,
) {
  if (presents === undefined) return null;
  return presentsText(
    handle,
    presents.map((screen) => {
      const declared = actions.get(screen);
      if (declared?.kind !== "screen")
        throw new Error(
          `${name} presents ${screen}, which is not a screen of ${handle}`,
        );
      return { action: screen, when: declared.definition.describe.when };
    }),
  );
}

/**
 * The handles of the plugin's credentials that an agent's tools resolve, as their factories declare
 * them. It leaves out the run's hub credential, which every run has.
 */
// A tools module exports a defineTools factory; only calling it shows the tools it makes.
function isAgentTools(value: unknown): value is AgentTools {
  return typeof value === "function";
}

function toolCredentials(tools: AgentTools, role: string): string[] {
  const handles = new Set<string>();
  for (const { credentials } of tools({ role })) {
    if (credentials === undefined) continue;
    for (const { handle } of credentials)
      if (handle !== HUB_CREDENTIAL_HANDLE) handles.add(handle);
  }
  return [...handles];
}

// The default starter's first message: the instruction, each other input field on a line of its own,
// the documents filed, the kind to file the result under, and the skill packs.
function agentAssignment(
  { instruction, ...fields }: typeof AgentInput.infer,
  filing: readonly string[],
  versions: ReadonlyMap<string, FiledVersion>,
  skills: string,
) {
  const named: string[] = [];
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === "string") named.push(`${name}: ${value}`);
    else named.push(`${name}: ${JSON.stringify(value)}`);
  }
  const filed = [...versions].map(
    ([kind, { version }]) => `${kind} (version ${version})`,
  );
  const parts = [instruction, named.join("\n")];
  if (filed.length === 0) parts.push("Nothing is filed in the project yet.");
  else parts.push(`Filed in the project: ${filed.join(", ")}.`);
  for (const kind of filing) {
    if (versions.has(kind))
      parts.push(
        `File your result with write_artifact as kind ${kind}. A version of it is already filed: read it first, as yours replaces it.`,
      );
    else parts.push(`File your result with write_artifact as kind ${kind}.`);
  }
  parts.push(skills.trim());
  return parts.filter((part) => part !== "").join("\n\n");
}

// The starter of an agent a plugin declares: one run, whose first message is built from the action's
// checked input and the project, filing under each kind the action's returns name.
function agentStarter(agent: string, returns: readonly Fact[]): Starter {
  return {
    check: (start) => {
      if (startsAgent(start) && start.agent === agent) return undefined;
      return `starts the agent ${agent}`;
    },
    reads: ["instruction"],
    run: async (_start, input, project, skills) => {
      const checked = AgentInput.assert(input);
      const filing = resolveFacts(returns, checked)
        .map(parseFact)
        .flatMap(({ prefix, value, not }) => {
          if (not === undefined && prefix === "filed" && value !== undefined) {
            return [value];
          }
          return [];
        });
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

function installAction(
  specialist: SpecialistBuilder,
  actions: Manifested["actions"],
  action: string,
  declared: Declared,
  installing: Installing,
): Action {
  const { handle } = specialist;
  if (declared.kind === "screen")
    return installScreen(handle, action, declared, installing);
  if (declared.kind === "check")
    return installCheck(handle, action, declared, installing);
  if (declared.kind === "task")
    throw new Error(`${handle} ${action} is a task, installed apart`);
  const { builder, definition: workflow } = declared;
  const { known, factText, packs, starters } = installing;
  const name = `${handle} ${action}`;
  const facts = [...(builder.requires ?? []).flat(), ...builder.returns];
  const requires = () =>
    `Requires: ${requiresText(builder.requires ?? [], factText)}.`;
  const { summary, when, unless, fields } = workflow.describe;
  checkFacts(name, facts, known, (field) => Object.hasOwn(fields, field));
  const { start } = builder;
  if (startsAgent(start) && !Object.hasOwn(specialist.agents, start.agent))
    throw new Error(
      `${name} starts the agent ${start.agent}, which ${handle} does not declare`,
    );
  const started = startedBy(start);
  let starter: Starter | undefined;
  if (startsAgent(start)) starter = agentStarter(start.agent, builder.returns);
  else starter = starters.get(start.workflow);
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
  const notCheck = builder.done?.find(
    (check) => actions.get(check)?.kind !== "check",
  );
  if (notCheck !== undefined)
    throw new Error(
      `${name} is done when ${notCheck} passes, which is not a check of ${handle}`,
    );
  return {
    kind: "workflow",
    plugin: handle,
    action,
    name,
    builder,
    when,
    unless,
    description: summary,
    guidance: [
      ...lines(name, workflow.describe, summary),
      requires(),
      ...suppliedText(builder.reads ?? []),
      inputText(fields),
    ].join("\n"),
    validate: (raw) => validateWorkflowInput(name, workflow, raw),
    presents: presentsOf(name, handle, actions, builder.presents),
    removes: workflow.describe.says?.removes,
    packs: packs.filter(({ serves }) => serves.includes(name)),
    workflow: started,
    starter,
    keep: (kept) => keptFor(name, workflow.record, builder.writes ?? [], kept),
  };
}

function keptFor(
  name: string,
  schema: Type | undefined,
  writes: readonly string[],
  { record, values }: Kept,
): KeptCheck {
  const unwritten = Object.keys(values ?? {}).find(
    (value) => !writes.includes(value),
  );
  if (unwritten !== undefined)
    return { ok: false, problem: `${name} does not write ${unwritten}` };
  if (record === undefined) return { ok: true, record };
  if (schema === undefined)
    return { ok: false, problem: `${name} declares no record` };
  const checked = schema(record);
  if (checked instanceof type.errors)
    return { ok: false, problem: `${name} record ${checked.summary}` };
  return { ok: true, record: checked };
}

function specialistPlugin(
  builder: SpecialistBuilder,
  declared: Manifested["actions"],
  about: Manifested["about"],
  installing: Installing,
): SpecialistPlugin {
  const { handle } = builder;
  const { description } = about;
  const { packs } = installing;
  const installed: Action[] = [];
  for (const [name, each] of declared)
    if (each.kind !== "task")
      installed.push(installAction(builder, declared, name, each, installing));
  const shown = installed.filter(isShownAction);
  const actions = installed.filter((action) => !isShownAction(action));
  const tasks = [];
  for (const [name, each] of declared)
    if (each.kind === "task")
      tasks.push(installTask(handle, name, each, installing));
  const own = packs
    .filter((pack) => pack.specialist === handle && pack.depth === 0)
    .map((pack) => pack.builder.handle);
  const guidance = [
    ...lines(handle, builder, description),
    `Start one of its actions with execute({ plugin: "${handle}", action, input }), with the input that action describes; a screen opens the same way.`,
  ];
  if (own.length > 0)
    guidance.push(
      `Its agent has skill packs it opens as the work calls for them, which are not started: ${own.join(", ")}.`,
    );
  guidance.push(...actions.flatMap((action) => ["", action.guidance]));
  return {
    builder,
    package: about.package,
    label: about.label,
    description,
    actions,
    tasks,
    shown,
    guidance: guidance.join("\n"),
  };
}

async function readyPlanPlugin(
  found: Found,
  declared: ReadyPlanManifest,
  about: Manifested["about"],
  known: ReadonlySet<Fact>,
): Promise<ReadyPlanPlugin> {
  const { description } = about;
  if (typeof declared.steps === "string") {
    const steps = ReadyPlanBuilder.get("steps")(
      await found.module(declared.steps),
    );
    if (steps instanceof type.errors)
      throw new Error(
        `${declared.handle}'s steps ${declared.steps} must export its steps: ${steps.summary}`,
      );
    declared.steps = steps;
  }
  const builder = ReadyPlanBuilder.assert(declared);
  checkFacts(
    builder.handle,
    [
      ...builder.steps.flatMap((step) => [
        ...step.requires,
        ...approvalFacts(step.approval),
      ]),
      ...[builder.ends].filter((ends) => ends !== undefined),
    ],
    known,
    () => false,
  );
  return {
    builder,
    package: about.package,
    label: about.label,
    description,
    guidance: [
      ...lines(builder.handle, builder, description),
      "",
      (await found.text(builder.guidance)).trim(),
    ].join("\n"),
  };
}

// Every action a ready-made plan names is an action of each installed specialist with its handle, so
// whichever of them a project uses has it. A screen is a step too: asking the person is work. A
// plan's takeDown action must be work an agent does, not a screen or a check, and it starts with no
// input, so nothing the coordinator writes can widen what the person agreed to remove.
function checkCatalog(plugins: readonly Plugin[]) {
  const specialists = plugins.filter(isSpecialist);
  const offered = (handle: string, name: string) => {
    const sharing = specialists.filter(
      ({ builder }) => builder.handle === handle,
    );
    return (
      sharing.length > 0 &&
      sharing.every(({ actions }) =>
        actions.some((action) => action.action === name),
      )
    );
  };
  for (const { builder } of plugins) {
    if (builder.runs !== "plan") continue;
    for (const step of builder.steps)
      if (!offered(step.plugin, step.action))
        throw new Error(
          `${builder.handle} names ${step.plugin} ${step.action}, which is not an installed action of every plugin with that handle`,
        );
    const { takeDown } = builder;
    if (takeDown === undefined) continue;
    const removing = specialists
      .filter(({ builder: each }) => each.handle === takeDown.plugin)
      .map(({ actions }) =>
        actions
          .filter(isWorkflowAction)
          .find(({ action }) => action === takeDown.action),
      );
    const named = `${builder.handle} takes down with ${takeDown.plugin} ${takeDown.action}`;
    if (removing.length === 0 || removing.includes(undefined))
      throw new Error(
        `${named}, which is not an installed workflow action of every plugin with that handle`,
      );
    if (removing.some((action) => action?.validate({}).ok !== true))
      throw new Error(
        `${named}, which does not start on no input: give each of its fields a default`,
      );
  }
}

function makersOfActions(actions: readonly Action[], fact: Fact): Action[] {
  return actions.filter((action) =>
    (action.builder.returns ?? []).some((made) => makes(made, fact)),
  );
}

function actionKey(plugin: string, action: string) {
  return `${plugin}\0${action}`;
}

function indexActions(actions: readonly Action[]) {
  const indexed = new Map<string, Action>();
  for (const action of actions) {
    const key = actionKey(action.plugin, action.action);
    // Validation sees every variant of a handle; the first supplies its plan step's facts.
    if (!indexed.has(key)) indexed.set(key, action);
  }
  return indexed;
}

// A ready-made plan's step asks for the person's go-ahead only through its approval, so what it
// requires names no fact that only a screen's answer makes true. And no step the person may not
// decline needs a fact that only steps they may decline make true in the same plan, since
// declining those would leave the plan with no way on.
function checkReadyPlanSteps(plugins: readonly Plugin[]) {
  const actions = plugins
    .filter(isSpecialist)
    .flatMap(({ actions }) => actions);
  const actionsByKey = indexActions(actions);
  const goAhead = (fact: Fact) => {
    const makers = makersOfActions(actions, fact);
    return makers.length > 0 && makers.every(isScreenAction);
  };
  for (const { builder } of plugins) {
    if (builder.runs !== "plan") continue;
    for (const step of builder.steps) {
      const gate = step.requires.find(goAhead);
      if (gate !== undefined)
        throw new Error(
          `${builder.handle}'s step ${step.plugin} ${step.action} requires ${gate}, which only the person's answer makes true; say it with approval instead`,
        );
    }
    builder.steps.forEach(({ plugin, action, after }, at) => {
      const earlier = builder.steps.slice(0, at);
      if (
        after &&
        !earlier.some(
          (each) =>
            each.plugin === after.plugin && each.action === after.action,
        )
      )
        throw new Error(
          `${builder.handle}'s step ${plugin} ${action} waits for ${after.plugin} ${after.action}, which is not an earlier step of the plan`,
        );
    });
    const making = builder.steps.map((step) => {
      const returns =
        actionsByKey.get(actionKey(step.plugin, step.action))?.builder
          .returns ?? [];
      return { step, made: resolveFacts(returns, step.input) };
    });
    for (const { step } of making) {
      if (step.optional) continue;
      for (const fact of step.requires) {
        const makers = making.filter((maker) =>
          maker.made.some((each) => makes(each, fact)),
        );
        const optional = makers.find((maker) => maker.step.optional);
        if (optional && makers.every((maker) => maker.step.optional))
          throw new Error(
            `${builder.handle}'s step ${step.plugin} ${step.action} needs ${fact}, which only its optional step ${optional.step.plugin} ${optional.step.action} makes true; declining that step would leave the plan with no way on, so make it required or drop ${fact} from what the step needs`,
          );
      }
    }
  }
}

// Each pack with the specialist its chain of extends reaches and the workflow actions every pack in
// that chain serves, ordered as a tree: each pack before the packs that narrow it.
async function loadPacks(
  packs: readonly ReturnType<typeof packOf>[],
  manifests: readonly Manifested[],
): Promise<SkillPack[]> {
  const handles = new Set(manifests.map(({ builder }) => builder.handle));
  const byHandle = new Map<string, SkillsBuilder>();
  for (const { builder } of packs) {
    if (handles.has(builder.handle) || byHandle.has(builder.handle))
      throw new Error(`${builder.handle} is installed twice`);
    byHandle.set(builder.handle, builder);
  }
  const loaded = await Promise.all(
    packs.map(async ({ found, builder }) => {
      // The pack, then each pack it narrows, up to the one that extends the specialist.
      const chain = [builder];
      for (
        let parent = byHandle.get(builder.extends);
        parent;
        parent = byHandle.get(parent.extends)
      ) {
        if (chain.includes(parent))
          throw new Error(`${builder.handle} extends itself`);
        chain.push(parent);
      }
      const top = chain[chain.length - 1]!;
      const extended = manifests.find(
        (manifest) => manifest.builder.handle === top.extends,
      );
      const specialist = extended?.builder;
      if (extended === undefined || specialist?.runs !== "specialist")
        throw new Error(
          `${top.handle} extends ${top.extends}, which is not an installed specialist or skill pack`,
        );
      const unknown = builder.actions?.find(
        (action) => !Object.hasOwn(specialist.actions, action),
      );
      if (unknown !== undefined)
        throw new Error(
          `${builder.handle} names ${unknown}, which is not an action of ${specialist.handle}`,
        );
      const files = await found.files(builder.skills);
      if (Object.keys(files).length === 0)
        throw new Error(
          `${builder.handle}'s skills ${builder.skills} holds no files`,
        );
      return {
        builder,
        specialist: specialist.handle,
        serves: [...extended.actions]
          .filter(
            ([action, declared]) =>
              declared.kind === "workflow" &&
              chain.every(
                (pack) => !pack.actions || pack.actions.includes(action),
              ),
          )
          .map(([action]) => `${specialist.handle} ${action}`),
        path: chain
          .map((pack) => pack.handle)
          .reverse()
          .join("/"),
        depth: chain.length - 1,
        files,
      };
    }),
  );
  const narrowing = (extended: string): SkillPack[] =>
    loaded
      .filter((pack) => pack.builder.extends === extended)
      .sort((a, b) => a.builder.handle.localeCompare(b.builder.handle))
      .flatMap((pack) => [pack, ...narrowing(pack.builder.handle)]);
  return [...new Set(loaded.map((pack) => pack.specialist))].flatMap(narrowing);
}

// Each workflow a plugin starts itself, by the name its actions' start blocks give it.
async function pluginStarters(manifests: readonly Manifested[]) {
  const starters = new Map<string, Starter>();
  for (const { found, builder } of manifests) {
    if (builder.runs !== "specialist") continue;
    for (const [workflow, path] of Object.entries(builder.starters ?? {})) {
      if (starters.has(workflow))
        throw new Error(
          `${builder.handle} starts ${workflow}, which another starter starts too`,
        );
      const starter = await found.module(path);
      if (!isStarter(starter))
        throw new Error(
          `${builder.handle}'s starter ${path} has no starter as its default export`,
        );
      starters.set(workflow, starter);
    }
  }
  return starters;
}

// Each declared agent's package: its declaration read, with what the actions that start it name.
async function agentPackages(
  found: Found,
  builder: SpecialistBuilder,
  actions: Manifested["actions"],
) {
  return Promise.all(
    Object.entries(builder.agents).map(async ([name, declared]) => {
      const starting = [];
      for (const [action, entry] of actions)
        if (
          entry.kind === "workflow" &&
          startedBy(entry.builder.start) === name
        )
          starting.push({ action, builder: entry.builder });
      const role = declaredRole(builder, declared.role);
      let workspace: Workspace | null = null;
      if (declared.workspace !== undefined)
        workspace = Workspace.assert(await found.module(declared.workspace));
      let inputs: string | null = null;
      if (declared.inputs !== undefined) {
        if (workspace === null)
          throw new Error(
            `${builder.handle}'s agent ${name} declares inputs ${declared.inputs} and no workspace to make them from`,
          );
        if (!(await found.has(declared.inputs)))
          throw new Error(
            `${builder.handle}'s agent ${name} has no inputs module inside plugins/${found.folder} at ${declared.inputs}`,
          );
        if (typeof (await found.module(declared.inputs)) !== "function")
          throw new Error(
            `${builder.handle}'s agent ${name} inputs module ${declared.inputs} has no defineWorkspaceInputs function as its default export`,
          );
        inputs = join(found.folder, declared.inputs);
      }
      // The agent's runs bind the credentials its tools resolve, so only those hold back the
      // actions that start it. Each must be one the plugin declares, since only those are pushed to
      // a run.
      let credentials: string[] = [];
      if (declared.tools !== undefined) {
        if (!(await found.has(declared.tools)))
          throw new Error(
            `${builder.handle}'s agent ${name} has no tools module inside plugins/${found.folder} at ${declared.tools}`,
          );
        const tools = await found.module(declared.tools);
        if (!isAgentTools(tools))
          throw new Error(
            `${builder.handle}'s agent ${name} tools module ${declared.tools} has no defineTools factory as its default export`,
          );
        credentials = toolCredentials(tools, role.name);
        const undeclared = credentials.find(
          (handle) => !Object.hasOwn(builder.credentials, handle),
        );
        if (undeclared !== undefined)
          throw new Error(
            `${builder.handle}'s agent ${name} tools module ${declared.tools} uses the credential ${undeclared}, which ${builder.handle} does not declare`,
          );
      }
      const { prompt, promptVariants } = await agentPrompt(
        found,
        builder.handle,
        name,
        declared,
      );
      let skills = {};
      if (declared.skills !== undefined)
        skills = bySkill(await found.files(declared.skills));
      let toolsPath: string | null = null;
      if (declared.tools !== undefined)
        toolsPath = join(found.folder, declared.tools);
      const agent: AgentPackage = {
        name,
        prompt,
        role,
        skills,
        files: declared.files ?? null,
        workspace,
        inputs,
        tools: toolsPath,
        fileBeforeDone:
          starting.length > 0 &&
          starting.every(({ builder }) =>
            builder.returns.some((fact) => {
              const { prefix, value, not } = parseFact(fact);
              return (
                not === undefined && prefix === "filed" && value !== undefined
              );
            }),
          ),
        presents: startedPresents(builder.handle, name, starting, actions),
        done: startedDone(builder.handle, name, starting, workspace),
        credentials,
        // A provisioned credential is bound optional too, so the run that makes it starts without it.
        optional: credentials.filter((credential) => {
          const declaration = builder.credentials[credential];
          if (declaration === undefined) return false;
          return (
            notNeededWhileOf(declaration) !== undefined ||
            isProvisioned(declaration)
          );
        }),
      };
      if (promptVariants !== undefined) agent.promptVariants = promptVariants;
      return [name, { role: role.name, agent }] as const;
    }),
  );
}

// The package a start block starts: the agent it names, or the workflow its starter deploys.
function startedBy(start: Start) {
  if (startsAgent(start)) return start.agent;
  return start.workflow;
}

async function agentPrompt(
  found: Found,
  handle: string,
  name: string,
  { prompt }: AgentBuilder,
): Promise<LoadedAgentPrompt> {
  if (isText(prompt)) return { prompt: (await found.text(prompt)).trim() };
  const loaded = await found.module(prompt);
  const parsed = AgentPromptModule(loaded);
  if (parsed instanceof type.errors)
    throw new Error(
      `${handle}'s agent ${name} names ${prompt} as its prompt, whose default export is invalid: ${parsed.summary}`,
    );
  if (typeof parsed === "string") return { prompt: parsed };
  const result: LoadedAgentPrompt = {
    prompt: parsed.default,
  };
  if (parsed.variants !== undefined) result.promptVariants = parsed.variants;
  return result;
}

// A skills folder's files as each skill's, by the folder each sits in, SKILL.md first.
const bySkill = (files: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    [...byFolder(files)].map(([skill, own]) => [
      skill,
      Object.fromEntries(
        Object.entries(own).sort(
          ([a], [b]) => Number(b === "SKILL.md") - Number(a === "SKILL.md"),
        ),
      ),
    ]),
  );

// The screens that show an agent's finished work, which every action starting it must agree on.
function startedPresents(
  handle: string,
  name: string,
  starting: readonly { action: string; builder: WorkflowActionBuilder }[],
  actions: Manifested["actions"],
) {
  const presents = new Set(
    starting.map(({ action, builder }) =>
      presentsOf(`${handle} ${action}`, handle, actions, builder.presents),
    ),
  );
  if (presents.size > 1)
    throw new Error(
      `${starting.map(({ action }) => `${handle} ${action}`).join(", ")} start ${name} but present different screens`,
    );
  return [...presents][0] ?? null;
}

// The checks the hub runs on an agent's saved app before its reply counts as done. A run is not told
// which action started it, so every action starting it must name the same checks, and only an agent
// whose workspace holds the app can have them run.
function startedDone(
  handle: string,
  name: string,
  starting: readonly { action: string; builder: WorkflowActionBuilder }[],
  workspace: Workspace | null,
) {
  const named = new Set(
    starting.map(({ builder }) => JSON.stringify(builder.done ?? [])),
  );
  if (named.size > 1)
    throw new Error(
      `${starting.map(({ action }) => `${handle} ${action}`).join(", ")} start ${name} but are done on different checks`,
    );
  const checks = starting[0]?.builder.done ?? [];
  if (checks.length === 0) return null;
  if (workspace?.kind !== "app")
    throw new Error(
      `${handle}'s agent ${name} is done when ${checks.join(", ")} pass, but it declares no app workspace to run them on`,
    );
  return { plugin: handle, checks };
}

// The host's model settings and output budgets with every one the specialists declare. Plugins may
// declare one name alike, so each runs without the others; told apart, a name would run differently
// by which plugin is installed.
function declaredModels(manifests: readonly Manifested[], host: Host) {
  const settings = new Map(host.settings);
  const budgets = new Map(host.budgets);
  const declare = <T extends object>(
    into: Map<string, T>,
    what: string,
    where: string,
    declared: Readonly<Record<string, T>> | undefined,
  ) => {
    for (const [name, declaration] of Object.entries(declared ?? {})) {
      const known = into.get(name);
      if (known && !alike(known, declaration))
        throw new Error(`${where} declares ${what} ${name} unlike another`);
      into.set(name, declaration);
    }
  };
  for (const { builder, about } of manifests) {
    if (builder.runs !== "specialist") continue;
    declare(settings, "model setting", about.package, builder.settings);
    declare(budgets, "output budget", about.package, builder.budgets);
  }
  return { settings, budgets };
}

const alike = (one: object, other: object) => {
  const entries = Object.entries(one);
  return (
    entries.length === Object.keys(other).length &&
    entries.every(([key, value]) => Reflect.get(other, key) === value)
  );
};

// Every role the specialists declare, each checked against what the host runs: a model setting, an
// output budget and preferences it has. No two plugins declare one name, whose runs would be
// indistinguishable.
function declaredRoles(
  manifests: readonly Manifested[],
  host: Host,
  models: ReturnType<typeof declaredModels>,
) {
  const roles = new Map<string, Role>();
  for (const { builder, about } of manifests) {
    if (builder.runs !== "specialist") continue;
    for (const role of builder.roles ?? []) {
      const where = `${about.package}'s role ${role.name}`;
      if (roles.has(role.name))
        throw new Error(`${where} is declared by another plugin too`);
      if (!models.settings.has(role.model))
        throw new Error(`${where} runs on ${role.model}, no model setting`);
      if (!models.budgets.has(role.limits))
        throw new Error(`${where} has limits ${role.limits}, no output budget`);
      const unknown = (role.preferences ?? []).find(
        (id) => !host.preferences.has(id),
      );
      if (unknown !== undefined)
        throw new Error(`${where} reads ${unknown}, no preference`);
      roles.set(role.name, role);
    }
  }
  return roles;
}

// Each workflow package a plugin brings, by name: at its entry's path in the plugins folder, or the
// agent it declares.
async function pluginPackages(manifests: readonly Manifested[]) {
  const packages = new Map<string, PluginPackage>();
  // Two plugins with one handle may well bring a package of the same name, which only one can be.
  const owners = new Map<string, string>();
  for (const { found, builder, about, actions } of manifests) {
    if (builder.runs !== "specialist") continue;
    for (const [name, { entry }] of Object.entries(builder.packages))
      if (!(await found.has(entry)))
        throw new Error(
          `${about.package}'s workflow package ${name} has no entry inside plugins/${found.folder} at ${entry}`,
        );
    for (const [name, brought] of [
      ...Object.entries(builder.packages).map(
        ([name, { entry, role }]) =>
          [
            name,
            {
              entry: join(found.folder, entry),
              role: declaredRole(builder, role).name,
            },
          ] as const,
      ),
      ...(await agentPackages(found, builder, actions)),
    ]) {
      const other = owners.get(name);
      if (other !== undefined)
        throw new Error(
          `${about.package} installs the workflow package ${name}, which ${other} installs too`,
        );
      packages.set(name, brought);
      owners.set(name, about.package);
    }
  }
  return packages;
}

// Every starter the specialists declare, by name, with its folder's files; no two plugins declare
// one name, and at most one starter is the legacy default.
async function appStarters(manifests: readonly Manifested[]) {
  const starters = new Map<string, StarterFiles>();
  for (const { found, builder, about } of manifests) {
    if (builder.runs !== "specialist") continue;
    for (const [name, starter] of Object.entries(builder.appStarters ?? {})) {
      if (starters.has(name))
        throw new Error(
          `${about.package}'s starter ${name} is declared by another plugin too`,
        );
      starters.set(name, {
        ...starter,
        files: await found.files(starter.folder),
      });
    }
  }
  const legacy = [...starters].filter(([, { legacyDefault }]) => legacyDefault);
  if (legacy.length > 1)
    throw new Error(
      `${legacy.map(([name]) => name).join(" and ")} are each the legacy default starter; at most one may be`,
    );
  return { starters, legacy: legacy[0] };
}

// A folder's files as each of its own folders' files, by that folder's name.
function byFolder(files: Readonly<Record<string, string>>) {
  const folders = new Map<string, Record<string, string>>();
  for (const [path, text] of Object.entries(files)) {
    const [id, ...rest] = path.split("/");
    if (id === undefined || rest.length === 0) continue;
    folders.set(id, { ...folders.get(id), [rest.join("/")]: text });
  }
  return folders;
}

// A declared folder's files, or none when the manifest declares no folder.
async function folderFiles(found: Found, folder: string | undefined) {
  if (folder === undefined) return {};
  return found.files(folder);
}

// A design's tokens entry names one of its plugin's own values, declared as the type the host reads.
function checkTokenValue(
  plugin: string,
  values: Readonly<Record<string, ValueDeclaration>> | undefined,
  name: string,
  kind: ValueType,
  holds: string,
) {
  if (values?.[name]?.type === kind) return;
  throw new Error(
    `${plugin}'s design keeps ${holds} in ${name}, which it does not declare as a ${kind} value`,
  );
}

// The design workspace the one plugin that declares it brings, read: each look starts from one of
// its themes, and its tokens entry names values it declares.
async function declaredDesign(
  manifests: readonly Manifested[],
): Promise<Design | undefined> {
  const declaring = [];
  for (const { found, builder, about } of manifests)
    if (builder.runs === "specialist" && builder.design)
      declaring.push({
        found,
        design: builder.design,
        values: builder.values,
        about,
      });
  if (declaring.length > 1)
    throw new Error(
      `${declaring.map(({ about }) => about.package).join(" and ")} each declare a design workspace; at most one may`,
    );
  const [declared] = declaring;
  if (declared === undefined) return undefined;
  const { found, design, values, about } = declared;
  const themes = byFolder(await folderFiles(found, design.themes));
  const unthemed = design.looks.find(
    ({ theme }) => theme !== undefined && !themes.has(theme),
  );
  if (unthemed !== undefined)
    throw new Error(
      `${about.package}'s look ${unthemed.id} starts from ${unthemed.theme}, which is not one of its themes`,
    );
  if (design.tokens) {
    const { sets, use } = design.tokens;
    checkTokenValue(about.package, values, sets, "json", "its token sets");
    checkTokenValue(about.package, values, use, "text", "the set in use");
  }
  return {
    starter: await folderFiles(found, design.starter),
    themes,
    looks: design.looks,
    tokens: design.tokens,
    themeOf: (label) => {
      const look = lookOf(design, label);
      return look && design.looks.find(({ id }) => id === look.theme);
    },
  };
}

// Of each handle several plugins share, the one these project values select, else the default.
function choose(
  shared: ReturnType<typeof sharedHandles<Plugin>>,
  values: Readonly<Record<string, unknown>>,
) {
  return shared.map(({ handle, preset, sharing }): Choice => {
    const selected = values[selectionName(handle)];
    const using =
      sharing.find((plugin) => plugin.package === selected) ?? preset;
    const choice: Choice = {
      handle,
      using,
      others: sharing.filter((plugin) => plugin !== using),
    };
    if (typeof selected === "string" && selected !== using.package)
      choice.missing = selected;
    return choice;
  });
}

/** The plugins found, each checked against its manifest and the host; a wrong one is thrown. */
export async function loadCatalog(
  found: readonly Found[],
  host: Host,
): Promise<Catalog> {
  const manifests = await Promise.all(
    found.filter((each) => !RunsSkills.allows(each.manifest)).map(manifested),
  );
  const packs = await loadPacks(
    found.filter((each) => RunsSkills.allows(each.manifest)).map(packOf),
    manifests,
  );
  const values = declaredValues(manifests);
  const credentials = declaredCredentials(manifests, values);
  const pluginSettings = pluginSettingsOf(manifests);
  const made = checkMade(manifests);
  const known = new Set([...host.facts, ...made.keys()]);
  const factText = factWords(manifests, host.facts, made);
  const starters = await pluginStarters(manifests);
  const plugins = await Promise.all(
    manifests.map(
      async ({ found, builder, about, actions }): Promise<Plugin> => {
        if (builder.runs === "specialist")
          return specialistPlugin(builder, actions, about, {
            known,
            factText,
            packs,
            values,
            preferences: host.preferences,
            starters,
          });
        return readyPlanPlugin(found, builder, about, known);
      },
    ),
  );
  checkCatalog(plugins);
  checkReadyPlanSteps(plugins);
  checkHeldBackScreen(plugins);
  const models = declaredModels(manifests, host);
  const roles = declaredRoles(manifests, host, models);
  const packages = await pluginPackages(manifests);
  const code = await appStarters(manifests);
  const design = await declaredDesign(manifests);
  const shared = sharedHandles(plugins, (plugin) => plugin.package);
  // The one place the installed plugins are narrowed to one per handle.
  const catalogOf = (choices: readonly Choice[]): Catalog => {
    const using = plugins.filter((plugin) =>
      choices.every(
        (choice) =>
          choice.handle !== plugin.builder.handle || choice.using === plugin,
      ),
    );
    const specialists = using.filter(isSpecialist);
    const actions = specialists.flatMap(({ actions }) => actions);
    const actionsByKey = indexActions(actions);
    const pluginsByHandle = new Map(
      using.map((plugin) => [plugin.builder.handle, plugin]),
    );
    return {
      plugins: using,
      screens: actions.filter(isScreenAction),
      tasks: specialists.flatMap(({ tasks }) => tasks),
      shown: specialists.flatMap(({ shown }) => shown),
      actions,
      action: (plugin, name) => {
        if (name === undefined) return undefined;
        return actionsByKey.get(actionKey(plugin, name));
      },
      makers: (fact) => makersOfActions(actions, fact),
      installed: (handle) => pluginsByHandle.get(handle),
      factText,
      values,
      credentials,
      packages,
      roles: [...roles.values()],
      role: (name) => roles.get(name),
      settings: models.settings,
      budgets: models.budgets,
      appStarters: code.starters,
      legacyStarter: code.legacy && {
        name: code.legacy[0],
        starter: code.legacy[1],
      },
      design,
      choices,
      pluginSettings,
      select: (selected) => catalogOf(choose(shared, selected)),
    };
  };
  return catalogOf(choose(shared, {}));
}
