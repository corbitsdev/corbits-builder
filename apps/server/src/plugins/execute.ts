import { isDeepStrictEqual } from "node:util";
import {
  actionSteps,
  awaitsGoAhead,
  isDeclined,
  stepsForAction,
} from "@corbits-builder/plan";
import {
  credentialProvider,
  notNeededMaxAgeMsOf,
  notNeededWhileOf,
  wrongFields,
  type Fact,
  type Started,
  type ValueDeclaration,
} from "@corbits-builder/plugin";
import type {
  PlanViewChild,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import type {
  ResolvedPluginSettings,
  WorkAdmission,
} from "@corbits-builder/schemas/plugin-settings";
import { type } from "arktype";
import {
  isDirectorAction,
  isReadyPlan,
  isSurfaceAction,
  type Action,
  type Catalog,
  type DirectorAction,
  type SpecialistPlugin,
  type SurfaceAction,
} from "./catalog.ts";
import {
  Execute,
  EXECUTE_FIELDS,
  forCount,
  missingText,
  projectState,
  settingsLines,
  valueText,
  wrongCall,
  type Project,
} from "./discover.ts";
import {
  effectiveAfter,
  isReady,
  makes,
  makersIn,
  parseFact,
  readiness,
  recoveryActions,
  resolveFacts,
  standingOf,
  templateField,
  type Readiness,
  type StepGate,
} from "./facts.ts";

/** A screen an execute call waits on: its answer is the call's result, or the call then runs. */
export type ExecutePause = {
  plugin: string;
  action: string;
  input: Record<string, unknown>;
  resume: "result" | "rerun";
};

type ExecuteCall =
  | { refused: string }
  | {
      surface: SurfaceAction;
      input: Record<string, unknown>;
      waits: PlanViewChild[];
    }
  | {
      plugin: SpecialistPlugin;
      action: DirectorAction;
      checked: unknown;
      stepId: string | undefined;
      ready: Readiness;
      waits: PlanViewChild[];
      settings: ResolvedPluginSettings | undefined;
    };

type Outcome = { content: string; isError?: true };
type Values = ReadonlyMap<string, ValueDeclaration>;

export const startAfter = (runIds: string) =>
  `Start this again once it reports back, or stop it first with builder agents stop ${runIds}.`;

const modelWrites = (values: Values, writes: readonly string[]) =>
  writes.filter((name) => !values.get(name)?.private);

const writesText = (values: Values, writes: readonly string[]) =>
  [
    "\n\nWhen you learn any of these project values, write them to out/values.json as one JSON object keyed by name:",
    ...writes.map(
      (name) =>
        `- ${name} (${[values.get(name)?.type].flat().join(" or ")}): ${values.get(name)?.about}`,
    ),
  ].join("\n");

const savedByToolsText = (writes: readonly string[]) =>
  `\n\nBuilder saves ${writes.join(", ")} itself; do not write ${forCount(writes.length, "it", "them")}.`;

function assignedValuesText(
  values: Values,
  read: Readonly<Record<string, unknown>>,
) {
  const set = Object.entries(read).filter(
    ([, value]) => value !== null && value !== undefined,
  );
  if (set.length === 0) return "";
  return [
    "\n\nFollow these project values:",
    ...set.map(
      ([name, value]) =>
        `- ${name}: ${values.get(name)?.about} ${valueText(value, values.get(name), "assigned")}`,
    ),
  ].join("\n");
}

function stepAdvice(
  steps: readonly StepGate[],
  makers: (fact: Fact) => string[],
  factText: (fact: Fact) => string,
) {
  return steps
    .filter(({ advice }) => advice.length > 0)
    .map(
      ({ step, advice }) =>
        `Plan step "${step}" suggests first: ${advice.map((fact) => missingText([fact], makers(fact), factText)).join("; ")}. This started without it.`,
    )
    .join("\n");
}

function startedText(
  name: string,
  { runs, notStarted }: Started,
  advice: string,
) {
  const agents = runs.map(({ runId, concept }) =>
    concept === undefined ? runId : `${runId} (${concept})`,
  );
  const lines = [
    agents.length > 0
      ? `Started ${name} as ${agents.join(", ")}.`
      : `${name} started no agent.`,
  ];
  for (const { concept, reason } of notStarted)
    lines.push(`Not started: ${concept}. ${reason}`);
  if (advice !== "") lines.push(advice);
  return lines.join("\n");
}

const RawRecord = type("Record<string, unknown>");

function requirementRefusal(
  catalog: Catalog,
  action: Action,
  ready: Readiness,
) {
  if (isReady(ready)) return undefined;
  const not = isSurfaceAction(action) ? "opened" : "started";
  const makers = makersIn(catalog);
  const factText = (fact: Fact) => catalog.factText(fact);
  const lines = [`${action.name} was not ${not}.`];
  if (ready.own.length > 0) {
    const [only] = ready.own;
    const alternatives =
      ready.own.length === 1 && only ? only.map((fact) => [fact]) : ready.own;
    lines.push(
      forCount(ready.own.length, "It needs:", "It needs one of these:"),
      ...alternatives.map(
        (facts) => `  - ${missingText(facts, facts.flatMap(makers), factText)}`,
      ),
    );
  }
  for (const { step, goAhead } of ready.steps.filter(
    ({ goAhead }) => goAhead.length > 0,
  )) {
    lines.push(
      `Plan step "${step}" waits for the person's go-ahead:`,
      ...goAhead.map(
        (fact) => `  - ${missingText([fact], makers(fact), factText)}`,
      ),
    );
  }
  for (const { step, waitsFor } of ready.steps.filter(
    ({ waitsFor }) => waitsFor.length > 0,
  )) {
    lines.push(
      `Plan step "${step}" waits for these steps to finish:`,
      ...waitsFor.map((title) => `  - ${title}`),
    );
  }
  const recovery = recoveryActions(makers, ready);
  lines.push(
    recovery.length > 0
      ? `Next: ${recovery.join("; ")}; then run builder execute ${action.name} again.`
      : `Next: start what makes this true, or ask the person; then builder execute ${action.name} again.`,
  );
  return lines.join("\n");
}

async function readValues(
  project: Project,
  names: readonly string[],
): Promise<Record<string, unknown>> {
  return names.length === 0 ? {} : project.values(names);
}

async function screenRefusal(
  catalog: Catalog,
  project: Project,
  screen: SurfaceAction,
  input: unknown,
) {
  const values = await readValues(project, screen.builder.reads ?? []);
  const refused = screen.refusal(
    input,
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, value ?? undefined]),
    ),
  );
  if (refused !== undefined || screen.builder.requires === undefined)
    return refused;
  const { facts, personFacts, asksApprovals } = await project.state();
  return requirementRefusal(
    catalog,
    screen,
    readiness(
      screen,
      { facts, personFacts, asksApprovals },
      [],
      new Map(),
      input,
    ),
  );
}

function resolveAction(
  catalog: Catalog,
  handle: string,
  name: string | undefined,
): { refused: string } | { plugin: SpecialistPlugin; action: Action } {
  const plugin = catalog.installed(handle);
  if (!plugin) {
    return {
      refused: `No plugin ${JSON.stringify(handle)}, so nothing was started. Plugins: ${[...new Set(catalog.plugins.map(({ builder }) => builder.handle))].join(", ")}. builder discover finds the one that fits.`,
    };
  }
  if (isReadyPlan(plugin)) {
    return {
      refused: `${plugin.builder.handle} is a ready-made plan, not an action, so nothing was started. Next: builder set_plan --plan ${plugin.builder.handle}.`,
    };
  }
  const action = catalog.action(plugin.builder.handle, name);
  if (!action) {
    const refusal =
      name === undefined
        ? `Name one of ${plugin.builder.handle}'s actions, so nothing was started.`
        : `${plugin.builder.handle} has no action ${JSON.stringify(name)}, so nothing was started.`;
    return {
      refused: `${refusal} Its actions: ${plugin.actions.map((each) => each.action).join(", ")}. builder discover --plugin ${plugin.builder.handle} says what each does.`,
    };
  }
  return { plugin, action };
}

const isEmpty = (input: unknown) =>
  typeof input === "object" &&
  input !== null &&
  Object.keys(input).length === 0;

function stepsFor(
  action: Action,
  input: unknown,
  steps: readonly PlanViewStep[],
) {
  const returns = action.builder.returns ?? [];
  const making = resolveFacts(returns, input);
  return stepsForAction(steps, action).filter(
    (step) =>
      isEmpty(step.input) ||
      isDeepStrictEqual(resolveFacts(returns, step.input), making),
  );
}

const stepDeclined = (name: string, title: string) =>
  `${name} was not started: the person declined the plan step "${title}". Do not start it another way; carry on with the rest of the plan.`;

async function resolveScreenCall(
  project: Project,
  action: SurfaceAction,
  input: Record<string, unknown>,
): Promise<ExecuteCall> {
  const { steps } = await project.plan();
  const matching = stepsForAction(steps, action);
  const declined = matching.find(isDeclined);
  if (declined && matching.every(({ finished }) => finished))
    return { refused: stepDeclined(action.name, declined.title) };
  const stepStanding = standingOf(steps);
  const waits = actionSteps(steps).filter(
    ({ id, finished }) =>
      !finished &&
      matching.some(
        (step) =>
          !step.finished && effectiveAfter(step.after, stepStanding) === id,
      ),
  );
  return { surface: action, input, waits };
}

async function resolveWorkflowCall(
  catalog: Catalog,
  project: Project,
  plugin: SpecialistPlugin,
  action: DirectorAction,
  asked: typeof Execute.infer,
  settings: ResolvedPluginSettings | undefined,
): Promise<ExecuteCall> {
  const state = await projectState(catalog, project);
  const checked = action.validate(asked.input ?? {});
  if (!checked.ok) {
    const example = action.acceptsInstruction
      ? `builder execute ${action.name} --input '{"instruction":"..."}' (or pass plain prose with --input "...")`
      : `builder execute ${action.name} --input '{...}'`;
    return {
      refused: `${checked.text}\nNext: ${example}. Run builder discover --plugin ${action.plugin} --action ${action.action} for all input fields.`,
    };
  }
  const { plan } = state;
  const doing = stepsFor(action, checked.input, plan.steps);
  const declined = doing.find(isDeclined);
  if (declined) return { refused: stepDeclined(action.name, declined.title) };
  const open = doing.filter(({ finished }) => !finished);
  const asking = open.find(awaitsGoAhead);
  if (asking) {
    return {
      refused: `${action.name} was not started: the person asked to be consulted before the plan step "${asking.title}" and gives the go-ahead on the plan. Do not start it another way; carry on with the rest of the plan.`,
    };
  }
  let stepId = doing.find(({ id }) => id === asked.step)?.id;
  if (stepId === undefined && open.length === 1) stepId = open[0]?.id;
  const stepStanding = standingOf(plan.steps);
  const ready = readiness(action, state, open, stepStanding, checked.input);
  const waits = actionSteps(plan.steps).filter(
    ({ id, finished }) =>
      !finished &&
      open.some(({ after }) => effectiveAfter(after, stepStanding) === id),
  );
  return {
    plugin,
    action,
    checked: checked.input,
    stepId,
    ready,
    waits,
    settings,
  };
}

function coerceInstructionInput(catalog: Catalog, raw: unknown): unknown {
  if (!RawRecord.allows(raw) || typeof raw["input"] !== "string") return raw;
  const plugin = typeof raw["plugin"] === "string" ? raw["plugin"] : undefined;
  const actionName =
    typeof raw["action"] === "string" ? raw["action"] : undefined;
  if (plugin === undefined || actionName === undefined) return raw;
  const action = catalog.action(plugin, actionName);
  if (!action || !isDirectorAction(action) || !action.acceptsInstruction)
    return raw;
  return { ...raw, input: { instruction: raw["input"] } };
}

async function executing(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<ExecuteCall> {
  const normalized = coerceInstructionInput(catalog, raw);
  const asked = Execute(normalized);
  if (asked instanceof type.errors) {
    return {
      refused: `${wrongCall("execute", "nothing was started", wrongFields(asked), EXECUTE_FIELDS)}\nNext: builder execute <plugin> <action> --input '{...}' (or builder discover --query "..." to find actions).`,
    };
  }
  const resolved = resolveAction(catalog, asked.plugin, asked.action);
  if ("refused" in resolved) return resolved;
  const { plugin, action } = resolved;
  const work: WorkAdmission = { plugin: action.plugin, action: action.action };
  if (asked.step !== undefined) work.step = asked.step;
  const standing = await project.workStanding(work);
  if (!standing.admitted) return { refused: standing.hint };
  if (isSurfaceAction(action))
    return resolveScreenCall(project, action, asked.input ?? {});
  return resolveWorkflowCall(
    catalog,
    project,
    plugin,
    action,
    asked,
    standing.settings,
  );
}

const pauseOnScreen = (
  screen: SurfaceAction,
  input: ExecutePause["input"],
  resume: ExecutePause["resume"],
): ExecutePause => ({
  plugin: screen.plugin,
  action: screen.action,
  input,
  resume,
});

async function waitedScreen(
  catalog: Catalog,
  project: Project,
  waits: readonly PlanViewChild[],
  resume: ExecutePause["resume"] = "result",
): Promise<ExecutePause | undefined> {
  const [step] = waits;
  if (waits.length !== 1 || step === undefined) return undefined;
  const { steps } = await project.plan();
  const waitedId = effectiveAfter(step.after, standingOf(steps));
  const earlier = actionSteps(steps).filter(
    ({ id, finished }) => !finished && id === waitedId,
  );
  if (earlier.length > 0)
    return waitedScreen(catalog, project, earlier, resume);
  const call = await executing(catalog, project, {
    plugin: step.plugin,
    action: step.action,
    input: step.input,
    step: step.id,
  });
  if (!("surface" in call)) return undefined;
  const pause =
    (await screenRefusal(catalog, project, call.surface, call.input)) ??
    pauseOnScreen(call.surface, call.input, resume);
  return typeof pause === "string" ? undefined : pause;
}

const takesDown = (catalog: Catalog, action: Action) =>
  catalog.plugins
    .filter(isReadyPlan)
    .some(
      ({ builder: { takeDown } }) =>
        takeDown?.plugin === action.plugin && takeDown.action === action.action,
    );

function inputForFacts(
  action: Pick<Action, "builder">,
  facts: readonly Fact[],
) {
  return Object.fromEntries(
    (action.builder.returns ?? []).flatMap((made) => {
      const field = templateField(made);
      if (field === undefined) return [];
      const named = facts
        .filter((fact) => makes(made, fact))
        .map((fact) => parseFact(fact).value ?? fact);
      return [[field, named]];
    }),
  );
}

function notNeededValueActive(
  value: unknown,
  maxAgeMs: number | undefined,
): boolean {
  if (value === undefined || value === null) return false;
  if (maxAgeMs === undefined) return true;
  if (typeof value !== "string") return false;
  const acceptedAt = Date.parse(value);
  if (!Number.isFinite(acceptedAt)) return false;
  return Date.now() - acceptedAt < maxAgeMs;
}

async function credentialPause(
  catalog: Catalog,
  project: Project,
  plugin: SpecialistPlugin,
  action: DirectorAction,
): Promise<ExecutePause | string | undefined> {
  const credentials = Object.entries(plugin.builder.credentials);
  const instead = credentials.flatMap(([, declaration]) => {
    const notNeededWhile = notNeededWhileOf(declaration);
    return notNeededWhile === undefined ? [] : [notNeededWhile];
  });
  const set = await readValues(project, instead);
  const saved = await Promise.all(
    credentials.map(async ([name, declaration]) => {
      const notNeededWhile = notNeededWhileOf(declaration);
      if (
        notNeededWhile !== undefined &&
        notNeededValueActive(
          set[notNeededWhile],
          notNeededMaxAgeMsOf(declaration),
        )
      )
        return true;
      return project.hasCredential(credentialProvider(name));
    }),
  );
  const missing = credentials.filter(
    ([name], index) =>
      !saved[index] && !(action.builder.provisions ?? []).includes(name),
  );
  const held =
    missing.find(([, declaration]) => "screen" in declaration) ?? missing[0];
  if (!held) return undefined;
  const [name, declaration] = held;
  if (!("screen" in declaration)) {
    const makers = plugin.actions
      .filter(isDirectorAction)
      .filter(({ builder }) => builder.provisions?.includes(name))
      .filter((maker) => !takesDown(catalog, maker))
      .map((maker) => maker.name);
    return `${action.name} was not started: it needs ${declaration.about}, which ${makers.join(" or ")} makes. Start ${forCount(makers.length, "it", "one of them")} first, or wait for the agent making it; then run builder execute ${action.name} again.`;
  }
  const form = catalog.surfaces.find(
    (screen) =>
      screen.plugin === action.plugin && screen.action === declaration.screen,
  );
  if (!form)
    throw new Error(
      `${action.plugin}'s credential ${name} names no screen ${declaration.screen}`,
    );
  return (
    (await screenRefusal(catalog, project, form, {})) ??
    pauseOnScreen(form, {}, "rerun")
  );
}

async function approvalPause(
  catalog: Catalog,
  project: Project,
  ready: Readiness,
  waits: readonly PlanViewChild[],
): Promise<ExecutePause | undefined> {
  const awaited = ready.steps.flatMap(({ goAhead }) => goAhead);
  if (awaited.length === 0)
    return waitedScreen(catalog, project, waits, "rerun");
  const approving = catalog.surfaces.filter((screen) =>
    awaited.every((fact) =>
      (screen.builder.returns ?? []).some((made) => makes(made, fact)),
    ),
  );
  const [screen] = approving;
  if (approving.length !== 1 || !screen) return undefined;
  const input = inputForFacts(screen, awaited);
  if ((await screenRefusal(catalog, project, screen, input)) !== undefined)
    return undefined;
  return pauseOnScreen(screen, input, "rerun");
}

export async function executePause(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<ExecutePause | string | undefined> {
  const call = await executing(catalog, project, raw);
  if ("refused" in call) return undefined;
  if ("surface" in call) {
    const earlier = await waitedScreen(catalog, project, call.waits);
    if (earlier !== undefined) return earlier;
    return (
      (await screenRefusal(catalog, project, call.surface, call.input)) ??
      pauseOnScreen(call.surface, call.input, "result")
    );
  }
  const { plugin, action, ready, waits } = call;
  if (ready.own.length > 0) return undefined;
  const credential = await credentialPause(catalog, project, plugin, action);
  if (credential !== undefined) return credential;
  return approvalPause(catalog, project, ready, waits);
}

export async function execute(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<Outcome> {
  const call = await executing(catalog, project, raw);
  if ("refused" in call) return { content: call.refused, isError: true };
  if ("surface" in call)
    throw new Error(
      `${call.surface.name} is a surface, which the call pauses on before it runs`,
    );
  const { action, stepId, ready } = call;
  const refused = requirementRefusal(catalog, action, ready);
  if (refused !== undefined) return { content: refused, isError: true };
  const { reads = [], writes } = action.builder;
  const role = catalog.packages.get(action.workflow)?.role;
  let values =
    reads.length > 0
      ? assignedValuesText(catalog.values, await project.values(reads))
      : "";
  if (writes.length > 0) {
    const reported =
      role !== undefined ? modelWrites(catalog.values, writes) : [];
    const byTools = writes.filter((name) => !reported.includes(name));
    if (reported.length > 0) values += writesText(catalog.values, reported);
    if (byTools.length > 0) values += savedByToolsText(byTools);
  }
  if (
    call.settings !== undefined &&
    catalog.pluginSettings.has(action.plugin)
  ) {
    for (const line of settingsLines(catalog, call.settings, action.plugin))
      values += "\n\n" + line;
  }
  const started = await project.start(action, call.checked, values, stepId);
  return {
    content: startedText(
      action.name,
      started,
      stepAdvice(ready.steps, makersIn(catalog), (fact) =>
        catalog.factText(fact),
      ),
    ),
  };
}
