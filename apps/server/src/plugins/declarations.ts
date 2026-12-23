import { realpath, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  isDirector,
  isIntent,
  isProvisioned,
  isSurface,
  notNeededWhileOf,
  DirectorActionBuilder,
  DirectorPlugin,
  formFactorsIn,
  IntentActionBuilder,
  SurfaceActionBuilder,
  Workspace,
  type AgentBuilder,
  type AppStarter,
  type CredentialDeclaration,
  type Director,
  type Fact,
  type FormFactor,
  type HttpCredentialDeclaration,
  type Intent,
  type Removal,
  type SignIn,
  type SshCredentialDeclaration,
  type Starter,
  type Surface,
  type ValueDeclaration,
} from "@corbits-builder/plugin";
import { type } from "arktype";
import {
  makes,
  negated,
  parseFact,
  patternFact,
  templateField,
} from "./facts.ts";
import {
  SettingsDeclaration,
  settingsProblems,
  type Settings,
} from "./settings.ts";

/** A plugin's folder as found, before its manifest is checked. */
export type Found = {
  folder: string;
  manifest: unknown;
  has(path: string): Promise<boolean>;
  hasDir(path: string): Promise<boolean>;
  module(path: string): Promise<unknown>;
  text(path: string): Promise<string>;
  files(path: string): Promise<Record<string, string>>;
};

export type Declared =
  | {
      kind: "surface";
      builder: SurfaceActionBuilder;
      definition: Surface<unknown, unknown, unknown>;
    }
  | {
      kind: "director";
      builder: DirectorActionBuilder;
      definition: Director<unknown>;
    }
  | {
      kind: "intent";
      builder: IntentActionBuilder;
      definition: Intent<unknown>;
    };

export type Manifested = Awaited<ReturnType<typeof manifested>>;

export type PluginCredential = (
  | (Pick<HttpCredentialDeclaration, "about" | "origin" | "sends"> & {
      signIn?: SignIn;
    })
  | (Pick<SshCredentialDeclaration, "about" | "sends"> & { provisioned?: true })
) & { name: string; plugins: string[] };

export type StarterFiles = AppStarter & {
  files: Readonly<Record<string, string>>;
};

type AgentPackage = {
  prompt: string;
  formFactorPrompt?: string | undefined;
  files: string | undefined;
  skills: Readonly<Record<string, Readonly<Record<string, string>>>>;
  workspace: Workspace | null;
  inputs: string | null;
  fileBeforeDone: boolean;
  presents: string | null;
  offline: boolean;
};

export type PluginPackage = { role: string; agent: AgentPackage };
export type CatalogSkill = {
  plugin: string;
  files: Readonly<Record<string, string>>;
};

const BUILT = /(^|\/)(node_modules|dist)\//;
const VALUE_NAME = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const StarterExport = type({
  check: "Function",
  reads: "unknown[]",
  run: "Function",
});
const RemovalExport = type({
  "+": "reject",
  preRemovalCheck: "Function",
  "approval?": {
    "+": "reject",
    writes: "string[]",
    onApprove: "Function",
    onCancel: "Function",
  },
});
const isRemoval = (value: unknown): value is Removal =>
  RemovalExport.allows(value);
const isStarter = (value: unknown): value is Starter =>
  typeof value !== "function" && StarterExport.allows(value);
const NonEmptyPrompt = type("string").narrow(
  (value) => value.trim().length > 0,
);
// formFactors is the prompt for a run that designs for form factors, when the agent brings one.
const AgentPromptModule = NonEmptyPrompt.or({
  "+": "reject",
  default: NonEmptyPrompt,
  "formFactors?": NonEmptyPrompt,
});

export const startedBy = (start: DirectorActionBuilder["start"]) =>
  "workflow" in start ? start.workflow : start.agent;

async function isInside(root: string, target: string): Promise<boolean> {
  return (
    relative(await realpath(root), await realpath(target)).split(sep)[0] !==
    ".."
  );
}

async function assertInside(root: string, named: string): Promise<string> {
  const target = resolve(root, named);
  if (!(await isInside(root, target)))
    throw new Error(`path ${named} escapes plugin folder ${root}`);
  return realpath(target);
}

/** Every folder under plugins holding a plugin.ts module, in folder order. */
export async function readPluginFolder(plugins: string): Promise<Found[]> {
  const paths = [
    ...new Bun.Glob("*/plugin.ts").scanSync({ cwd: plugins }),
  ].sort();
  return Promise.all(
    paths.map(async (path) => {
      const folder = dirname(path);
      const root = join(plugins, folder);
      const manifest: unknown = (await import(resolve(root, "plugin.ts")))
        .default;
      return {
        folder,
        manifest,
        has: async (named: string) => {
          const filePath = resolve(root, named);
          return (
            (await Bun.file(filePath).exists()) && isInside(root, filePath)
          );
        },
        hasDir: async (named: string) => {
          const dirPath = resolve(root, named);
          try {
            const info = await stat(dirPath);
            return info.isDirectory() && (await isInside(root, dirPath));
          } catch {
            return false;
          }
        },
        module: async (named: string) =>
          (await import(await assertInside(root, named))).default,
        text: async (named: string) =>
          Bun.file(await assertInside(root, named)).text(),
        files: async (named: string) => {
          const cwd = await assertInside(root, named);
          const entries = [...new Bun.Glob("**/*").scanSync({ cwd })]
            .filter((entry) => !BUILT.test(entry))
            .sort();
          return Object.fromEntries(
            await Promise.all(
              entries.map(
                async (entry) =>
                  [
                    entry,
                    await Bun.file(
                      await assertInside(root, join(cwd, entry)),
                    ).text(),
                  ] as const,
              ),
            ),
          );
        },
      };
    }),
  );
}

/** Group a skills directory's files by skill folder, with SKILL.md ordered first. */
export function bySkill(
  files: Readonly<Record<string, string>>,
  requireSkillMd = false,
): Record<string, Record<string, string>> {
  const folders = new Map<string, [string, string][]>();
  for (const [path, text] of Object.entries(files)) {
    const slash = path.indexOf("/");
    if (slash === -1) continue;
    const id = path.slice(0, slash);
    let entries = folders.get(id);
    if (entries === undefined) {
      entries = [];
      folders.set(id, entries);
    }
    entries.push([path.slice(slash + 1), text]);
  }
  const grouped: Record<string, Record<string, string>> = {};
  for (const [skill, entries] of folders) {
    if (requireSkillMd && !entries.some(([name]) => name === "SKILL.md"))
      continue;
    entries.sort(
      ([a], [b]) => Number(b === "SKILL.md") - Number(a === "SKILL.md"),
    );
    grouped[skill] = Object.fromEntries(entries);
  }
  return grouped;
}

async function declaredAction(
  found: Found,
  handle: string,
  action: string,
  entry: object,
): Promise<Declared> {
  const name = `${handle} ${action}`;
  const files = {
    definition: `./src/${action}/definition.ts`,
    view: `./src/${action}/view.tsx`,
  };
  const where = `plugins/${found.folder}/plugin.ts: ${name}`;
  if (!(await found.has(files.definition)))
    throw new Error(`${where} has no ${files.definition}`);
  const definition = await found.module(files.definition);
  if (await found.has(files.view)) {
    const builder = SurfaceActionBuilder(entry);
    if (builder instanceof type.errors)
      throw new Error(
        `${where} is a surface, as its ${files.view} says: ${builder.summary}`,
      );
    if (!isSurface(definition))
      throw new Error(
        `${name}'s ${files.definition} has no surface as its default export`,
      );
    return { kind: "surface", builder, definition };
  }
  if (isIntent(definition)) {
    const builder = IntentActionBuilder(entry);
    if (builder instanceof type.errors)
      throw new Error(`${where} is an intent: ${builder.summary}`);
    return { kind: "intent", builder, definition };
  }
  const builder = DirectorActionBuilder(entry);
  if (builder instanceof type.errors)
    throw new Error(`${where} starts work, having no view: ${builder.summary}`);
  if (!isDirector(definition))
    throw new Error(
      `${name}'s ${files.definition} has no director as its default export`,
    );
  return { kind: "director", builder, definition };
}

async function declaredSettings(
  found: Found,
  builder: DirectorPlugin,
  label: string,
): Promise<Settings | undefined> {
  const path = builder.pluginSettings;
  if (path === undefined)
    return builder.toggleable
      ? { title: label || builder.handle, enabled: true, fields: {} }
      : undefined;
  const where = `plugins/${found.folder}/plugin.ts: ${builder.handle}'s pluginSettings ${path}`;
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

async function declaredRemoval(
  found: Found,
  { handle, removal: path }: DirectorPlugin,
): Promise<Removal | undefined> {
  if (path === undefined) return undefined;
  const where = `plugins/${found.folder}/plugin.ts: ${handle}'s removal ${path}`;
  if (!(await found.has(path)))
    throw new Error(`${where} is not a file inside its folder`);
  const removal = await found.module(path);
  if (!isRemoval(removal))
    throw new Error(`${where} has no defineRemoval default export`);
  return removal;
}

function checkProvisions(
  builder: DirectorPlugin,
  actions: ReadonlyMap<string, Declared>,
) {
  const provisioned = new Set<string>();
  for (const [action, declared] of actions) {
    if (declared.kind !== "director") continue;
    for (const name of declared.builder.provisions ?? []) {
      const declaration = builder.credentials[name];
      if (declaration === undefined || !isProvisioned(declaration)) {
        throw new Error(
          `${builder.handle} ${action} provisions ${name}, which ${builder.handle} does not declare as a provisioned credential`,
        );
      }
      provisioned.add(name);
    }
  }
  for (const [name, declaration] of Object.entries(builder.credentials)) {
    if (isProvisioned(declaration) && !provisioned.has(name)) {
      throw new Error(
        `${builder.handle}'s credential ${name} is provisioned, but no action of ${builder.handle} provisions it`,
      );
    }
  }
}

export async function manifested(found: Found) {
  const builder = DirectorPlugin(found.manifest);
  if (builder instanceof type.errors)
    throw new Error(`plugins/${found.folder}/plugin.ts: ${builder.summary}`);
  const about = {
    label: builder.label ?? (builder.description || found.folder),
    description: builder.description,
  };
  const actions = new Map<string, Declared>();
  for (const [action, entry] of Object.entries(builder.actions)) {
    actions.set(
      action,
      await declaredAction(found, builder.handle, action, entry),
    );
  }
  for (const [provider, declaration] of Object.entries(builder.credentials)) {
    if (
      "screen" in declaration &&
      actions.get(declaration.screen)?.kind !== "surface"
    ) {
      throw new Error(
        `${builder.handle}'s credential ${provider} shows its form on ${declaration.screen}, which is not a screen of ${builder.handle}`,
      );
    }
  }
  checkProvisions(builder, actions);
  const settings = await declaredSettings(found, builder, about.label);
  const removal = await declaredRemoval(found, builder);
  const skills = (await found.hasDir("./skills"))
    ? bySkill(await found.files("./skills"), true)
    : {};
  return { found, builder, about, actions, settings, removal, skills };
}

export const undeclared = (
  values: ReadonlyMap<string, ValueDeclaration>,
  named: readonly string[],
) => named.find((name) => !values.has(name));

export function pluginSettingsOf(manifests: readonly Manifested[]) {
  const byHandle = new Map<string, Settings>();
  for (const { builder, about, settings } of manifests) {
    byHandle.set(
      builder.handle,
      settings ?? {
        title: about.label || builder.handle,
        enabled: true,
        fields: {},
      },
    );
  }
  return byHandle;
}

export function checkFacts(
  name: string,
  facts: readonly Fact[],
  known: ReadonlySet<Fact>,
  takes: (field: string) => boolean,
) {
  const unknown = facts.find((fact) => {
    const field = templateField(fact);
    if (field === undefined) return !known.has(negated(fact) ?? fact);
    const { prefix, value } = parseFact(fact);
    const knownTemplate =
      (value !== undefined && (prefix === "filed" || prefix === "approved")) ||
      [...known].some((made) => makes(made, fact));
    return !takes(field) || !knownTemplate;
  });
  if (unknown !== undefined)
    throw new Error(
      `${name} names ${unknown}, which is not a fact Builder knows`,
    );
}

export function factWords(
  manifests: readonly Manifested[],
  host: ReadonlySet<Fact>,
) {
  const words = new Map<Fact, { handle: string; text: string }>();
  for (const { builder } of manifests) {
    for (const [fact, text] of Object.entries(builder.facts ?? {})) {
      if (!host.has(negated(fact) ?? fact))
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
  }
  for (const fact of host) {
    if (!patternFact(fact) && !words.has(fact))
      throw new Error(`Builder works out ${fact}, but no plugin describes it`);
  }
  return (fact: Fact): string => {
    const described = words.get(fact)?.text;
    if (described !== undefined) return described;
    const field = templateField(fact);
    if (field !== undefined) {
      return parseFact(fact).prefix === "filed"
        ? `each document named in ${field} is filed`
        : `the person approved each document named in ${field}`;
    }
    const pattern = patternFact(fact);
    if (pattern !== undefined) {
      return pattern.state === "filed"
        ? `the ${pattern.kind} document is filed`
        : `the person approved a version of the ${pattern.kind} document, or leaves approvals to you`;
    }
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

function checkActionValues(
  manifests: readonly Manifested[],
  values: ReadonlyMap<string, ValueDeclaration>,
  owners: ReadonlyMap<string, string>,
) {
  for (const { builder, actions } of manifests) {
    for (const [name, credential] of Object.entries(builder.credentials)) {
      for (const answer of "answers" in credential
        ? (credential.answers ?? [])
        : []) {
        const unwritable = Object.keys(answer.records ?? {}).find(
          (value) => !owners.has(value),
        );
        if (unwritable !== undefined) {
          throw new Error(
            `${builder.handle}'s ${name} credential records ${unwritable} from ${answer.to}, which no plugin declares as a project value kept in the project's store`,
          );
        }
      }
    }
    for (const [action, declared] of actions) {
      if (declared.kind === "intent") {
        const foreign = declared.definition.writes.find(
          (name) => owners.get(name) !== builder.handle,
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
      if (declared.kind === "director") {
        const unwritable = declared.builder.writes?.find(
          (name) => !owners.has(name),
        );
        if (unwritable !== undefined)
          throw new Error(
            `${builder.handle} ${action} writes ${unwritable}, which no plugin declares as a project value kept in the project's store`,
          );
      }
    }
  }
}

export function declaredValues(manifests: readonly Manifested[]) {
  const values = new Map<string, ValueDeclaration>();
  const owners = new Map<string, string>();
  for (const { builder } of manifests) {
    for (const [name, value] of Object.entries(builder.values ?? {})) {
      if (!VALUE_NAME.test(name))
        throw new Error(
          `${builder.handle} declares ${name}, which is not a namespaced value name such as brand.guidelines`,
        );
      if (values.has(name))
        throw new Error(
          `${builder.handle} declares ${name}, which ${owners.get(name) ?? "Builder"} declares too`,
        );
      values.set(name, value);
      owners.set(name, builder.handle);
    }
  }
  checkActionValues(manifests, values, owners);
  return values;
}

const sameSends = (
  a: CredentialDeclaration["sends"],
  b: CredentialDeclaration["sends"],
) =>
  typeof a === "string" || typeof b === "string"
    ? a === b
    : a.header === b.header && a.prefix === b.prefix;

const obtained = (declaration: CredentialDeclaration) =>
  JSON.stringify({
    signIn: "signIn" in declaration ? declaration.signIn : undefined,
    provisioned: isProvisioned(declaration),
  });

export function declaredCredentials(
  manifests: readonly Manifested[],
  values: ReadonlyMap<string, ValueDeclaration>,
) {
  const credentials = new Map<string, PluginCredential>();
  const firsts = new Map<string, { handle: string; obtained: string }>();
  for (const { builder } of manifests) {
    const named = builder.label ?? builder.handle;
    for (const [name, declaration] of Object.entries(builder.credentials)) {
      const notNeededWhile = notNeededWhileOf(declaration);
      if (notNeededWhile !== undefined && !values.has(notNeededWhile)) {
        throw new Error(
          `${builder.handle}'s credential ${name} is not needed while ${notNeededWhile} is set, but no plugin declares ${notNeededWhile} as a project value`,
        );
      }
      const earlier = credentials.get(name);
      const first = firsts.get(name);
      if (!earlier) {
        const common = { name, about: declaration.about, plugins: [named] };
        const cred: PluginCredential =
          "origin" in declaration
            ? {
                ...common,
                origin: declaration.origin,
                sends: declaration.sends,
                ...("signIn" in declaration && declaration.signIn
                  ? { signIn: declaration.signIn }
                  : {}),
              }
            : {
                ...common,
                sends: "ssh",
                ...(isProvisioned(declaration)
                  ? { provisioned: true as const }
                  : {}),
              };
        credentials.set(name, cred);
        firsts.set(name, {
          handle: builder.handle,
          obtained: obtained(declaration),
        });
        continue;
      }
      const earlierOrigin = "origin" in earlier ? earlier.origin : undefined;
      const declOrigin =
        "origin" in declaration ? declaration.origin : undefined;
      if (
        earlierOrigin !== declOrigin ||
        !sameSends(earlier.sends, declaration.sends)
      ) {
        throw new Error(
          `${builder.handle} and ${first?.handle} both declare the credential ${name}, sent to a different origin or a different way`,
        );
      }
      if (first?.obtained !== obtained(declaration)) {
        throw new Error(
          `${builder.handle} and ${first?.handle} both declare the credential ${name}, had a different way: by signing in, made by the server, or given on a form`,
        );
      }
      earlier.plugins.push(named);
    }
  }
  return [...credentials.values()];
}

function presentsOf(
  name: string,
  handle: string,
  actions: Manifested["actions"],
  presents: readonly string[] | undefined,
) {
  if (presents === undefined) return null;
  const items = presents.map((screen) => {
    const declared = actions.get(screen);
    if (declared?.kind !== "surface")
      throw new Error(
        `${name} presents ${screen}, which is not a screen of ${handle}`,
      );
    return `- builder execute ${handle} ${screen}: ${declared.definition.describe.when}`;
  });
  return [
    "After you save it, open the card that fits; Builder fills in the newest version:",
    ...items,
  ].join("\n");
}

async function agentPrompt(
  found: Found,
  handle: string,
  name: string,
  { prompt }: AgentBuilder,
): Promise<Pick<AgentPackage, "prompt" | "formFactorPrompt">> {
  if (prompt.endsWith(".md"))
    return { prompt: (await found.text(prompt)).trim() };
  const parsed = AgentPromptModule(await found.module(prompt));
  if (parsed instanceof type.errors)
    throw new Error(
      `${handle}'s agent ${name} names ${prompt} as its prompt, whose default export is invalid: ${parsed.summary}`,
    );
  return typeof parsed === "string"
    ? { prompt: parsed }
    : { prompt: parsed.default, formFactorPrompt: parsed.formFactors };
}

async function loadAgent(
  found: Found,
  builder: DirectorPlugin,
  actions: Manifested["actions"],
  name: string,
  declared: AgentBuilder,
) {
  const starting = [...actions].flatMap(([action, entry]) =>
    entry.kind === "director" && startedBy(entry.builder.start) === name
      ? [{ action, builder: entry.builder }]
      : [],
  );
  const workspace =
    declared.workspace !== undefined
      ? Workspace.assert(await found.module(declared.workspace))
      : null;
  let inputs: string | null = null;
  if (declared.inputs !== undefined) {
    if (!(await found.has(declared.inputs)))
      throw new Error(
        `${builder.handle}'s agent ${name} has no inputs module inside plugins/${found.folder} at ${declared.inputs}`,
      );
    if (typeof (await found.module(declared.inputs)) !== "function") {
      throw new Error(
        `${builder.handle}'s agent ${name} inputs module ${declared.inputs} has no defineWorkspaceInputs function as its default export`,
      );
    }
    inputs = join(found.folder, declared.inputs);
  }
  const presentsSet = new Set(
    starting.map(({ action, builder: actionBuilder }) =>
      presentsOf(
        `${builder.handle} ${action}`,
        builder.handle,
        actions,
        actionBuilder.presents,
      ),
    ),
  );
  if (presentsSet.size > 1)
    throw new Error(
      `${starting.map(({ action }) => `${builder.handle} ${action}`).join(", ")} start ${name} but present different screens`,
    );
  const agent: AgentPackage = {
    ...(await agentPrompt(found, builder.handle, name, declared)),
    files: declared.files,
    skills:
      declared.skills !== undefined
        ? bySkill(await found.files(declared.skills))
        : {},
    workspace,
    inputs,
    fileBeforeDone:
      starting.length > 0 &&
      starting.every(({ builder: actionBuilder }) =>
        actionBuilder.returns.some((fact) => {
          const { prefix, value, not } = parseFact(fact);
          return not === undefined && prefix === "filed" && value !== undefined;
        }),
      ),
    presents: [...presentsSet][0] ?? null,
    offline: declared.network === "none",
  };
  return [name, { role: name, agent }] as const;
}

export async function loadAssets(manifests: readonly Manifested[]) {
  const starters = new Map<string, Starter>();
  const packages = new Map<string, PluginPackage>();
  const appStarters = new Map<string, StarterFiles>();
  const skills = new Map<string, CatalogSkill>();
  for (const { found, builder, actions, skills: ownSkills } of manifests) {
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
    for (const [name, brought] of await Promise.all(
      Object.entries(builder.agents).map(([n, d]) =>
        loadAgent(found, builder, actions, n, d),
      ),
    )) {
      if (packages.has(name))
        throw new Error(
          `${builder.handle} installs the workflow package ${name}, which another plugin installs too`,
        );
      packages.set(name, brought);
    }
    for (const [name, starter] of Object.entries(builder.appStarters ?? {})) {
      if (appStarters.has(name))
        throw new Error(
          `${builder.handle}'s starter ${name} is declared by another plugin too`,
        );
      appStarters.set(name, {
        ...starter,
        files: await found.files(starter.folder),
      });
    }
    for (const [name, files] of Object.entries(ownSkills)) {
      if (skills.has(name))
        throw new Error(
          `${builder.handle} brings a skill named ${name}, and another plugin brings one too`,
        );
      skills.set(name, { plugin: builder.handle, files });
    }
  }
  return { starters, packages, appStarters, skills };
}

/** The form factors the installed plugins bring, by name. */
export type BuiltInFormFactors = Readonly<Record<string, FormFactor>>;

/** Reads the form factors the first time they are asked for; undefined when no plugin brings any. */
export function builtInFormFactors(manifests: readonly Manifested[]) {
  const folders = manifests.flatMap(({ found, builder }) => {
    const folder = builder.design?.formFactors;
    return folder === undefined ? [] : [{ found, folder }];
  });
  if (folders.length === 0) return undefined;
  const read = async (): Promise<BuiltInFormFactors> => {
    const files: Record<string, string> = {};
    for (const { found, folder } of folders)
      Object.assign(files, await found.files(join("assets", folder)));
    return formFactorsIn(files);
  };
  let once: Promise<BuiltInFormFactors> | undefined;
  return () => (once ??= read());
}
