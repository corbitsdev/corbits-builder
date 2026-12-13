import { isDeepStrictEqual } from "node:util";
import { type } from "arktype";
import {
  describedSchema,
  type Described,
} from "@corbits-builder/schemas/described-schema";
import {
  credentialProvider,
  notNeededWhileOf,
  wrongFields,
  type Fact,
  type Field,
  type HeldBackInput,
  type Started,
  type StarterProject,
} from "@corbits-builder/plugin";
import {
  isCheckAction,
  isReadyPlan,
  isScreenAction,
  isSpecialist,
  isWorkflowAction,
  startsAgent,
  offersReportValues,
  type Catalog,
} from "./catalog.ts";
import type {
  Action,
  CheckAction,
  Plugin,
  ReadyPlanPlugin,
  ScreenAction,
  SpecialistPlugin,
  WorkflowAction,
} from "./plugins.ts";
import {
  approvalFacts,
  holds,
  makes,
  parseFact,
  resolveFacts,
  templateField,
  unmet,
} from "./facts.ts";
import {
  actionSteps,
  awaitsGoAhead,
  insertSteps,
  isDeclined,
  isLeftToDo,
  isSkipped,
  readyPlanGroups,
  removeSteps,
  stepIds,
  stepsForAction,
  toWriteStep,
} from "@corbits-builder/plan";
import { isTurnedOff, settingsGuidance } from "./settings.ts";
import {
  ownValue,
  type ResolvedPluginSettings,
  type WorkAdmission,
  type WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import {
  PlanStepApprovalWrite,
  type DiscoverContext,
  type PlanChildWrite,
  type PlanGroupWrite,
  type PlanStepApproval,
  type PlanStepWrite,
  type PlanViewChild,
  type PlanViewStep,
} from "@corbits-builder/schemas/plan";
import { fields } from "./search/fields.ts";
import type { Strategy } from "./search/words.ts";
import {
  assignedValuesText,
  choiceText,
  DISCOVER_ACTION_NEEDS_PLUGIN,
  DISCOVER_MORE,
  DISCOVER_OWN_PLAN,
  gateNeverOpens,
  DISCOVER_NEEDS_ONE,
  foundPlugins,
  checkStandingText,
  isReady,
  noActionFound,
  noPluginFound,
  projectValuesText,
  readinessText,
  readyPlanListing,
  readyPlanDone,
  readyPlanFollowing,
  readyPlanFollowed,
  readyPlanIsAdded,
  planLine,
  optionalLeft,
  PLAN_STEP_REMINDER,
  notProvisioned,
  heldBackScreen,
  pluginSettingsText,
  stepAwaitsGoAhead,
  stepDeclined,
  specialistListing,
  stepAdvice,
  unknownAction,
  unknownPlugin,
  unknownRuns,
  unmetRequirement,
  wrongCall,
  savedByToolsText,
  modelWrites,
  writesText,
  type Readiness,
} from "./text.ts";

/** A run the coordinator started in the project, as the host lists it. */
export type Run = {
  runId: string;
  plugin: string;
  action: string;
  status: "deployed" | "running" | "completed" | "failed" | "cancelled";
};

/** What running a check answers: its result, or, for one that keeps trying, the id it reports by. */
export type CheckRan =
  | {
      ran: true;
      checkId: string;
      plugin: string;
      action: string;
      result: "pass" | "fail";
      summary: string;
      evidence: readonly string[];
    }
  | { started: true; plugin: string; action: string; checkId: string };

/** What the coordinator's tools need from the project they act on, which only the host can do. */
export type Project = StarterProject & {
  // Runs a check on its checked input against the project as saved.
  check(action: CheckAction, input: unknown): Promise<CheckRan>;
  // The handles of the ready-made plans the project is following, none whose ending fact holds.
  following(): Promise<readonly string[]>;
  setFollowing(handles: readonly string[]): Promise<unknown>;
  // Starts a workflow action on its checked input, its run's assignment ending with values, the
  // block of project values it reads and writes; each run is recorded as doing the plan step step.
  start(
    action: WorkflowAction,
    input: unknown,
    values: string,
    step: string | undefined,
  ): Promise<Started>;
  // The runs the coordinator started in the project that are at work or ended lately.
  runs(): Promise<readonly Run[]>;
  // Stops a run the coordinator started that is still at work.
  stop(runId: string): Promise<unknown>;
  // The project's plan as the host shows it, with what it says of each step besides what was saved.
  plan(): Promise<{ steps: readonly PlanViewStep[] }>;
  // Replaces the plan; a step saved with its id keeps the person's marks on it.
  savePlan(steps: readonly PlanStepWrite[]): Promise<unknown>;
  // Whether a credential of this name that deploy can use reaches the project, saved in its tenant or one above it.
  hasCredential(name: string): Promise<boolean>;
  // Whether the hub lets this work start now; it alone decides for a turned-off plugin.
  workStanding(work: WorkAdmission): Promise<WorkStanding>;
};

// The one place the search is chosen.
const search: Strategy = fields;

const MAX_FOUND = 5;

// One object rather than a union: providers want a tool's input schema to be a plain object.
export const Discover = type({
  "+": "reject",
  "query?": "string > 0",
  "group?": "string > 0",
  // One plugin's full guidance, or with action that one action's.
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
export const Runs = type({
  "+": "reject",
  operation: "'list' | 'stop'",
  "runIds?": type("string > 0").array().atLeastLength(1),
});

const DISCOVER_FIELDS = {
  query: {
    about:
      "What the person asked for, in their words. Set it to find the plugins that fit a request; leave it out when you pass group or plugin.",
  },
  plugin: {
    about:
      "A plugin's handle, as discover lists it, for its full guidance and the input each of its actions takes. Set it before you first start or open one of its actions; leave it out when you pass query or group.",
  },
  action: {
    about:
      "One of that plugin's actions, as discover lists them, for that action's guidance alone. Set it only together with plugin; leave it out for all of the plugin's guidance.",
  },
  group: {
    about:
      "A group's name, as discover lists the groups, to list every plugin in it. Set it to see every plugin for one kind of work; leave it out when you pass query or plugin.",
  },
} satisfies Record<keyof typeof Discover.infer, Described>;

const EXECUTE_FIELDS = {
  plugin: {
    about:
      "The handle of the specialist whose action to start or screen to open, one of the plugins discover lists. A ready-made plan is not one: add it with the plan tool.",
  },
  action: {
    about:
      "The name of the action to start or screen to open, one of that plugin's actions as discover lists them. Always set it: without it nothing starts.",
  },
  input: {
    about:
      "The input that action's guidance from discover describes. Leave it out only for an action that takes no input.",
  },
  step: {
    about:
      "The id of the plan step this start does, as the plan tool names it; the step must be for this same action. Set it whenever the work is a step of the plan, so the plan shows this run on it. Leave it out for work that is not on the plan.",
  },
} satisfies Record<keyof typeof Execute.infer, Described>;

const RUNS_FIELDS = {
  operation: {
    about: "What to do.",
    choices: {
      list: "List the runs you started that are at work or ended lately.",
      stop: "Stop each of runIds.",
    },
  },
  runIds: {
    about:
      "The runs to stop, as execute and list name them. Set it for stop; leave it out for list.",
  },
} satisfies Record<keyof typeof Runs.infer, Described>;

const PlanChildInput = type({
  "+": "reject",
  title: "string > 0",
  plugin: "string > 0",
  action: "string > 0",
  input: "Record<string, unknown>",
  "askFirst?": "boolean",
  "optional?": "boolean",
  "approval?": PlanStepApprovalWrite,
});
type PlanChildInput = typeof PlanChildInput.infer;
export const Plan = type({
  "+": "reject",
  operation: "'show' | 'set' | 'add' | 'remove'",
  "steps?": PlanChildInput.or({
    "+": "reject",
    title: "string > 0",
    steps: PlanChildInput.array(),
  }).array(),
  "plan?": "string > 0",
  "after?": "string > 0",
  "before?": "string > 0",
  "stepIds?": type("string > 0").array().atLeastLength(1),
});
type PlanCall = typeof Plan.infer;
type Problem = { field: string; problem: string };

// The fields each operation of plan takes besides operation.
const PLAN_TAKES: Record<PlanCall["operation"], readonly string[]> = {
  show: [],
  set: ["steps"],
  add: ["steps", "plan", "after", "before"],
  remove: ["stepIds"],
};

// A step on the plan: an action step, or a group holding action steps.
const STEP_FIELDS: Record<string, Described> = {
  title: {
    about: "What the step does, in a few words the person reads on the plan.",
  },
  plugin: {
    about:
      "For an action step: the handle of the plugin whose action it does, as discover lists it. Leave it out of a group.",
  },
  action: {
    about:
      "For an action step: the action it does, as discover lists that plugin's actions. Leave it out of a group.",
  },
  input: {
    about:
      "For an action step: the input that action's guidance describes. When only earlier work can say what it is, pass {} and give the real input when you start the step with execute. Leave it out of a group.",
  },
  askFirst: {
    about:
      "Set it to true when the person asked to be consulted before this step: it then waits until they give the go on the plan. Leave it out to let the step start once it is ready.",
  },
  optional: {
    about:
      "Set it to true when the person may decline this step because the work is complete without it, such as an extra review; a declined step is not started. Leave it out for a step the work needs.",
  },
  approval: {
    about:
      "Set it to hold the step until the person approves documents or chooses the design. Taking the step out of the plan takes its approval with it. Leave it out when the step needs no approval.",
    fields: {
      of: {
        about:
          'The document kinds to approve, as read_artifact lists them, or "design" for choosing the design.',
      },
      when: {
        about: "When the step waits.",
        choices: {
          required: "Always wait for the person's own approval.",
          optional:
            "Wait only while the person decides approvals rather than leaving them to you.",
        },
      },
    },
  },
};
STEP_FIELDS["steps"] = {
  about:
    "For a group: the action steps it holds, in order. A group holds no groups. Leave it out of an action step.",
  fields: STEP_FIELDS,
};

const PLAN_FIELDS = {
  operation: {
    about: "What to do; each answers with the plan as it now stands.",
    choices: {
      show: "The plan.",
      set: "Replace the plan with steps, a plan of your own; [] empties it. The project then follows no ready-made plan. Refused while the plan holds a step only the person may take out: one waiting for their approval, one running or done, or a required unfinished step of a plan under way. Use add and remove then.",
      add: "Add steps, or one ready-made plan, at the end, after the step after names or before the step before names.",
      remove:
        "Take out each step stepIds names, with the steps it holds; taking out a ready-made plan's group stops the project following that plan. A step only the person may take out is refused, and the refusal says what to do instead.",
    },
  },
  steps: {
    about:
      "For set and add: the steps, in order. Each is an action step { title, plugin, action, input, askFirst?, optional?, approval? }, which does one plugin action, or a group { title, steps }, which starts nothing and holds action steps. A step with both steps and an action is refused.",
    fields: STEP_FIELDS,
  },
  plan: {
    about:
      "For add, in place of steps: a ready-made plan, by its handle as discover lists it. It goes on as one group holding its steps, each saying whether the person may decline it, the approval it waits for and what it suggests having first, and the project follows that plan while its group is on the plan. Leave it out when you add steps of your own.",
  },
  after: {
    about:
      "For add: the id of the step the new steps go after. Leave out both after and before to add them at the end.",
  },
  before: {
    about:
      "For add, in place of after: the id of the step the new steps go before.",
  },
  stepIds: { about: "For remove: the ids of the steps to take out." },
} satisfies Record<keyof PlanCall, Described>;

/** The input schema of each of the coordinator's tools, as the model reads it. */
export const INPUT_SCHEMAS = {
  discover: describedSchema(Discover, DISCOVER_FIELDS),
  execute: describedSchema(Execute, EXECUTE_FIELDS),
  runs: describedSchema(Runs, RUNS_FIELDS),
  plan: describedSchema(Plan, PLAN_FIELDS),
};

/** What gates a plan step: the approval it waits for and the facts it suggests having first. */
type Gate = {
  requires?: readonly Fact[];
  approval?: PlanStepApproval;
  after?: string;
};
// Each plan step by id, with its title, whether it is finished or skipped, and its wait target.
export type StepStanding = ReadonlyMap<
  string,
  {
    title: string;
    finished: boolean;
    skipped: boolean;
    after?: string | undefined;
  }
>;

/** Each action step of a plan by id, with its title, whether it is finished or skipped, and its wait target. */
export const standingOf = (steps: readonly PlanViewStep[]): StepStanding =>
  new Map(
    actionSteps(steps).map(({ id, title, finished, state, after }) => [
      id,
      { title, finished, skipped: isSkipped(state), after },
    ]),
  );

// Walk backward past skipped steps so skipping an intermediate step keeps waiting on its earlier
// prerequisite.
function effectiveAfter(
  after: string | undefined,
  standing: StepStanding,
): string | undefined {
  const seen = new Set<string>();
  let current = after;
  while (current !== undefined) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    const entry = standing.get(current);
    if (entry === undefined) return undefined;
    if (!entry.skipped) return current;
    current = entry.after;
  }
  return undefined;
}

type PlannedStep = {
  id?: string | undefined;
  title: string;
  plugin: string;
  action: string;
  input: unknown;
  approval?: Gate["approval"];
};

type PlannedEntry = PlannedStep | { steps: readonly PlannedStep[] };

type ProjectState = Awaited<ReturnType<typeof projectState>>;

export type Outcome = { content: string; isError?: true };

/** What execute answers for a workflow action it started. */
type Result = {
  started: true;
  plugin: string;
  action: string;
  runs: Started["runs"];
  notStarted?: Started["notStarted"];
  // The screen actions that can show the finished work, as plugin and action.
  presents?: string[];
  // What the plan step the start does suggests doing first, and why.
  advice?: string;
};

/** A screen an execute call waits on: its answer is the call's result, or the call then runs. */
export type ExecutePause = {
  plugin: string;
  action: string;
  input: Record<string, unknown>;
  resume: "result" | "rerun";
};

// Each step of a ready-made plan with where it would stand on the project's plan, gated as adding
// the plan saves it.
const stepsOf = (
  catalog: Catalog,
  readyPlan: ReadyPlanPlugin,
  state: ProjectState,
) =>
  readyPlanStep(readyPlan).steps.map((step) => {
    const action = catalog.action(step.plugin, step.action);
    if (!action)
      throw new Error(
        `${readyPlan.builder.handle} names ${step.plugin} ${step.action}`,
      );
    let name = action.name;
    if (step.optional) name += " (optional, the person may decline it)";
    return {
      name,
      readiness: readinessText(
        readiness(action, state, [step], standingOf(state.plan.steps)),
        catalog.factText,
      ),
    };
  });

const formatStepRefusal = (
  number: string,
  step: Pick<PlannedStep, "title" | "plugin" | "action">,
  reason: string,
) => ({
  step: number,
  text: `Step ${number}, "${step.title}" (${step.plugin} ${step.action}), cannot be in the plan, so the plan was not saved.\n\n${reason}`,
});

const planFields = (catalog: Catalog): Record<string, Field> => ({
  operation: PLAN_FIELDS.operation,
  steps: PLAN_FIELDS.steps,
  plan: {
    about: PLAN_FIELDS.plan.about,
    choices: Object.fromEntries(
      catalog.plugins
        .filter(isReadyPlan)
        .map(({ builder, description }) => [builder.handle, description]),
    ),
  },
  after: PLAN_FIELDS.after,
  before: PLAN_FIELDS.before,
  stepIds: PLAN_FIELDS.stepIds,
});

const wrongPlanCall = (
  catalog: Catalog,
  wrong: readonly Problem[],
): Outcome => ({
  content: wrongCall(
    "plan",
    "the plan was not changed",
    wrong,
    planFields(catalog),
  ),
  isError: true,
});

const groupsOf = (plugins: readonly Plugin[]) => {
  const groups = new Map<string, Plugin[]>();
  for (const plugin of plugins)
    for (const group of plugin.builder.groups) {
      const members = groups.get(group) ?? [];
      members.push(plugin);
      groups.set(group, members);
    }
  return groups;
};

// The plugins a query, a group or a plugin's handle picks out.
function foundBy(plugins: readonly Plugin[], asked: typeof Discover.infer) {
  const { query, group, plugin } = asked;
  if (query !== undefined)
    return search(query, plugins)
      .slice(0, MAX_FOUND)
      .flatMap(({ handle }) =>
        plugins.filter((each) => each.builder.handle === handle),
      );
  if (group !== undefined) return groupsOf(plugins).get(group) ?? [];
  return plugins.filter((each) => each.builder.handle === plugin);
}

// The full guidance discover's plugin, and action when given, name, with status's word on the
// plugin and now's on the action; why nothing was found when either is not there.
function guidanceOf(
  catalog: Catalog,
  asked: typeof Discover.infer,
  status: (plugin: Plugin) => string[],
  now: (action: Action) => string[],
) {
  const { plugins } = catalog;
  const [plugin] = foundBy(plugins, asked);
  if (!plugin) return noPluginFound(asked, groupsOf(plugins));
  if (asked.action === undefined) return foundPlugins([plugin], status);
  let actions: readonly Action[] = [];
  if (isSpecialist(plugin)) actions = plugin.actions;
  const action = catalog.action(plugin.builder.handle, asked.action);
  if (!action)
    return noActionFound(
      plugin.builder.handle,
      asked.action,
      actions.map((each) => each.action),
    );
  return [action.guidance, ...now(action)].join("\n");
}

/** discover's arguments, or why they are wrong, with what discover takes among these plugins. */
export function checkedDiscover(plugins: readonly Plugin[], raw: unknown) {
  const takes: Record<string, Field> = {
    query: DISCOVER_FIELDS.query,
    plugin: DISCOVER_FIELDS.plugin,
    action: DISCOVER_FIELDS.action,
    group: {
      about: DISCOVER_FIELDS.group.about,
      choices: Object.fromEntries(
        [...groupsOf(plugins)].map(([group, members]) => [
          group,
          members.map(({ builder }) => builder.handle).join(", "),
        ]),
      ),
    },
  };
  const outcome = "nothing was found";
  const input = Discover(raw);
  if (input instanceof type.errors)
    return {
      error: wrongCall("discover", outcome, wrongFields(input), takes),
    };
  const asked = [input.query, input.group, input.plugin].filter(
    (named) => named !== undefined,
  );
  if (asked.length !== 1)
    return {
      error: wrongCall(
        "discover",
        outcome,
        [{ field: "query", problem: DISCOVER_NEEDS_ONE }],
        takes,
      ),
    };
  if (input.action !== undefined && input.plugin === undefined)
    return {
      error: wrongCall(
        "discover",
        outcome,
        [{ field: "action", problem: DISCOVER_ACTION_NEEDS_PLUGIN }],
        takes,
      ),
    };
  return { input };
}

const readyPlansOf = (catalog: Catalog, handles: readonly string[]) =>
  catalog.plugins
    .filter(isReadyPlan)
    .filter(({ builder }) => handles.includes(builder.handle));

// What is true of the project, its plan, and the ready-made plans it is following.
async function projectState(catalog: Catalog, project: Project) {
  const { facts, personFacts, asksApprovals, checks } = await project.state();
  const following = readyPlansOf(catalog, await project.following());
  const plan = await project.plan();
  return { facts, personFacts, asksApprovals, checks, following, plan };
}

/** The names of the actions whose finished work makes a fact true. */
export const makersIn = (catalog: Catalog) => (fact: Fact) =>
  catalog.makers(fact).map(({ name }) => name);

/**
 * What a plan step's gate asks that the project lacks. Its approval holds the step back: one
 * required always, on the person's own go-ahead, so approvals left to Builder do not count for it;
 * one optional only while the person decides approvals. What else the step requires is advice.
 */
export function gateOf(
  { requires = [], approval }: Gate,
  {
    facts,
    personFacts,
    asksApprovals,
  }: Pick<ProjectState, "facts" | "personFacts" | "asksApprovals">,
) {
  const when = approval?.when;
  let approvedBy = facts;
  if (when === "required") approvedBy = personFacts;
  const unapproved = approvalFacts(approval).filter(
    (fact) => !holds(fact, approvedBy),
  );
  const waits = when === "required" || (when === "optional" && asksApprovals);
  let goAhead: Fact[] = [];
  if (waits) goAhead = unapproved;
  const advice = [
    ...requires.filter((fact) => !holds(fact, facts)),
    ...unapproved.filter((fact) => !goAhead.includes(fact)),
  ];
  return { goAhead, advice };
}

// Where an action stands: what it lacks of its own requirements, for the input when there is one,
// what the gate of each plan step it would do asks of it, and the earlier steps that step waits for.
export function readiness(
  action: Action,
  state: Pick<ProjectState, "facts" | "personFacts" | "asksApprovals">,
  steps: readonly ({ title: string } & Gate)[],
  standing: StepStanding,
  input?: unknown,
): Readiness {
  const requires = (action.builder.requires ?? []).map((alternative) =>
    resolveFacts(alternative, input),
  );
  return {
    own: unmet(requires, state.facts),
    steps: steps.flatMap((step) => {
      const { goAhead, advice } = gateOf(step, state);
      const waitedId = effectiveAfter(step.after, standing);
      const waitsFor: string[] = [];
      if (waitedId !== undefined) {
        const waited = standing.get(waitedId);
        if (waited !== undefined && !waited.finished)
          waitsFor.push(waited.title);
      }
      if (goAhead.length + advice.length + waitsFor.length === 0) return [];
      return [{ step: step.title, goAhead, waitsFor, advice }];
    }),
  };
}

function requirementRefusal(
  catalog: Catalog,
  action: Action,
  ready: Readiness,
) {
  if (isReady(ready)) return undefined;
  let not: "shown" | "started" = "started";
  if (isScreenAction(action)) not = "shown";
  return unmetRequirement(
    action.name,
    ready,
    makersIn(catalog),
    catalog.factText,
    not,
  );
}

// The plan's action steps for this action whose gate still holds: a finished step's gate is spent.
const gatingSteps = (action: Action, steps: readonly PlanViewStep[]) =>
  stepsForAction(steps, action).filter((step) => !step.finished);

// Whether an action could start, or a screen open, in the project now; for a check that can run,
// its latest result.
function now(catalog: Catalog, action: Action, state: ProjectState) {
  const ready = readiness(
    action,
    state,
    gatingSteps(action, state.plan.steps),
    standingOf(state.plan.steps),
  );
  if (isCheckAction(action) && isReady(ready))
    return checkStandingText(
      state.checks.find(
        (check) =>
          check.plugin === action.plugin && check.action === action.action,
      ),
      Date.now(),
    );
  let standing = "can start now";
  if (isScreenAction(action)) standing = "can open now";
  return readinessText(ready, catalog.factText, standing);
}

// What discover adds about each plugin for this project.
function status(
  catalog: Catalog,
  plugin: Plugin,
  state: ProjectState,
): string[] {
  if (isReadyPlan(plugin)) {
    let standing = `Take it up with plan({ operation: "add", plan: "${plugin.builder.handle}" }): its steps go on the project's plan as a group, and the project follows it besides any ready-made plan it is following already.`;
    if (state.following.includes(plugin))
      standing = "This project is following it.";
    return [
      standing,
      "Steps:",
      ...stepsOf(catalog, plugin, state).map(
        ({ name, readiness: line }) => `  ${name}: ${line}`,
      ),
    ];
  }
  if (!isSpecialist(plugin)) return [];
  return [
    "",
    "Now:",
    ...plugin.actions.map(
      (action) => `  ${action.name}: ${now(catalog, action, state)}`,
    ),
  ];
}

// A plugin as discover lists it: a line for it, and a line for each action or step with where it
// stands for the project.
function listing(catalog: Catalog, plugin: Plugin, state: ProjectState) {
  const { handle } = plugin.builder;
  if (isSpecialist(plugin))
    return specialistListing(
      handle,
      plugin.description,
      plugin.actions.map((action) => ({
        action: action.action,
        screen: isScreenAction(action),
        when: action.when,
        now: now(catalog, action, state),
      })),
    );
  return readyPlanListing(
    handle,
    plugin.description,
    state.following.includes(plugin),
    stepsOf(catalog, plugin, state),
  );
}

/**
 * discover for a project, from what the host read of it in one call. A query or a group lists each
 * plugin found in a line or two, with where each action stands, and the project's values; a plugin,
 * or one of its actions, comes in full.
 */
export function discoverFor(
  catalog: Catalog,
  context: DiscoverContext,
  asked: typeof Discover.infer,
) {
  const state: ProjectState = {
    facts: new Set(context.facts),
    personFacts: new Set(context.personFacts),
    asksApprovals: context.asksApprovals,
    checks: context.checks,
    following: readyPlansOf(catalog, context.following),
    plan: { steps: context.steps },
  };
  // Asked by its handle, a turned-off plugin is still described; a search leaves it out.
  const found = foundBy(catalog.plugins, asked).filter(
    ({ builder }) =>
      asked.plugin !== undefined ||
      !isTurnedOff(context.plugins, builder.handle),
  );
  // A line on each handle found that several installed plugins share.
  const choices = catalog.choices
    .filter(({ using }) => found.includes(using))
    .map(choiceText);
  if (asked.plugin !== undefined)
    return [
      guidanceOf(
        catalog,
        asked,
        (plugin) => status(catalog, plugin, state),
        (action) => [`Now: ${now(catalog, action, state)}.`],
      ),
      ...settingsLines(catalog, context.plugins, asked.plugin),
      ...choices,
    ].join("\n\n");
  if (found.length === 0)
    return noPluginFound(asked, groupsOf(catalog.plugins));
  return [
    ...found.map((plugin) => listing(catalog, plugin, state)),
    ...choices,
    projectValuesText(catalog.values, context.values),
    planLine(actionSteps(state.plan.steps)),
    DISCOVER_OWN_PLAN,
    DISCOVER_MORE,
  ].join("\n\n");
}

// What discover and a started run read of a plugin's settings; nothing for a plugin without any.
function settingsLines(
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
  return [
    pluginSettingsText(
      declared.title,
      settings.enabled,
      declared.guidance,
      entries,
    ),
  ];
}

// The hub refuses a read of no names.
async function readValues(project: Project, names: readonly string[]) {
  if (names.length === 0) return {};
  return project.values(names);
}

/** Why a screen cannot be shown for this input in the project as it is, or undefined when it can. */
export async function screenRefusal(
  catalog: Catalog,
  project: Project,
  screen: ScreenAction,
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
  const ready = readiness(
    screen,
    { facts, personFacts, asksApprovals },
    [],
    new Map(),
    input,
  );
  return requirementRefusal(catalog, screen, ready);
}

// Plan steps and execute resolve the same installed action and use the same refusal wording.
function resolveAction(
  catalog: Catalog,
  handle: string,
  name: string | undefined,
): { refused: string } | { plugin: SpecialistPlugin; action: Action } {
  const plugin = catalog.installed(handle);
  if (!plugin)
    return {
      refused: unknownPlugin(
        handle,
        catalog.actions.map(({ name }) => name),
      ),
    };
  if (isReadyPlan(plugin))
    return { refused: readyPlanIsAdded(plugin.builder.handle) };
  const action = catalog.action(plugin.builder.handle, name);
  if (!action)
    return {
      refused: unknownAction(plugin.builder.handle, name, plugin.actions),
    };
  return { plugin, action };
}

/**
 * Why a plan cannot hold this step, or undefined when it can: its plugin and action must be
 * installed and its input must fit, refused in the words execute uses. What the action
 * requires is not asked, since a plan holds steps for later; a screen's input is checked without
 * the project's values, which it reads only when it is shown.
 */
export function planStepRefusal(
  catalog: Catalog,
  step: { plugin: string; action: string; input: unknown },
) {
  const resolved = resolveAction(catalog, step.plugin, step.action);
  if ("refused" in resolved) return resolved.refused;
  const { action } = resolved;
  if (isScreenAction(action)) return action.refusal(step.input, {});
  // A ready-made plan's step whose input only the work so far can say is held with none, and execute
  // checks the input it starts on.
  if (isWorkflowAction(action) && isEmpty(step.input)) return undefined;
  const checked = action.validate(step.input);
  if (!checked.ok) return checked.text;
  return undefined;
}

const isEmpty = (input: unknown) =>
  typeof input === "object" &&
  input !== null &&
  Object.keys(input).length === 0;

function numberPlanSteps(steps: readonly PlannedEntry[]) {
  const numbered: { number: string; step: PlannedStep }[] = [];
  for (let at = 0; at < steps.length; at += 1) {
    const entry = steps[at]!;
    if ("steps" in entry) {
      for (let under = 0; under < entry.steps.length; under += 1) {
        numbered.push({
          number: `${at + 1}.${under + 1}`,
          step: entry.steps[under]!,
        });
      }
      continue;
    }
    numbered.push({ number: `${at + 1}`, step: entry });
  }
  return numbered;
}

// Returns the first fact required by every maker of wanted that only own produces.
function findBlockingOwnFact(
  makers: readonly Action[],
  wanted: Fact,
  own: ReadonlySet<Fact>,
  available: ReadonlySet<Fact>,
): Fact | undefined {
  if (makers.length === 0) return undefined;
  let firstBlocked: Fact | undefined;
  for (const maker of makers) {
    const alternatives = maker.builder.requires;
    if (!alternatives || alternatives.length === 0) return undefined;
    const input = inputForFacts(maker, [wanted]);
    for (const alternative of alternatives) {
      const blocked = resolveFacts(alternative, input).find(
        (req) => own.has(req) && !holds(req, available),
      );
      if (blocked === undefined) return undefined;
      if (firstBlocked === undefined) firstBlocked = blocked;
    }
  }
  return firstBlocked;
}

// Rejects any step whose active approval gate waits on a fact that only the step's own action can unlock.
export function selfBlockingGate(
  catalog: Catalog,
  steps: readonly PlannedEntry[],
  state: Pick<ProjectState, "facts" | "personFacts" | "asksApprovals">,
) {
  const entries = numberPlanSteps(steps).map(({ number, step }) => {
    const action = catalog.action(step.plugin, step.action);
    const produces = new Set<Fact>();
    if (action?.builder.returns) {
      for (const fact of resolveFacts(action.builder.returns, step.input)) {
        if (templateField(fact) === undefined) produces.add(fact);
      }
    }
    let waitsOn = new Set<Fact>();
    if (step.approval) {
      waitsOn = new Set(gateOf({ approval: step.approval }, state).goAhead);
    }
    return {
      number,
      step,
      produces,
      waitsOn,
    };
  });

  for (const { number, step, produces, waitsOn } of entries) {
    if (produces.size === 0) continue;
    for (const wanted of waitsOn) {
      const available = new Set(state.facts);
      for (const other of entries) {
        if (other.waitsOn.has(wanted)) continue;
        for (const fact of other.produces) available.add(fact);
      }
      const makers = catalog.makers(wanted);
      const blocked = findBlockingOwnFact(makers, wanted, produces, available);
      if (blocked !== undefined) {
        return formatStepRefusal(
          number,
          step,
          gateNeverOpens(
            catalog.factText(wanted),
            makers.map(({ name }) => name),
            catalog.factText(blocked),
          ),
        );
      }
    }
  }
  return undefined;
}

/**
 * Why a plan cannot be saved, naming by its number the first step it cannot hold, such as 2.1 for
 * the first step under the second; undefined when it can.
 */
export function planRefusal(
  catalog: Catalog,
  steps: readonly PlannedEntry[],
  previous?: ReadonlyMap<
    string,
    { plugin: string; action: string; input: unknown }
  >,
) {
  for (const { number, step } of numberPlanSteps(steps)) {
    // Existing steps whose action is still installed keep unchanged legacy inputs across schema
    // narrowings so a protected historical step never blocks saving the rest of the plan.
    const prior = step.id !== undefined ? previous?.get(step.id) : undefined;
    if (
      prior !== undefined &&
      prior.plugin === step.plugin &&
      prior.action === step.action &&
      isDeepStrictEqual(prior.input, step.input) &&
      catalog.action(step.plugin, step.action) !== undefined
    )
      continue;
    const refused = planStepRefusal(catalog, step);
    if (refused !== undefined) return formatStepRefusal(number, step, refused);
  }
  return undefined;
}

// The plan steps this start would do: the same action, making the same facts for its input, as
// writer write for a user manual is not a step that writes a report. A step held with no input,
// which only the work so far can say, is done by any start of its action.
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

// What execute takes, with every plugin it can start.
const executeFields = (catalog: Catalog): Record<string, Field> => ({
  plugin: {
    about: EXECUTE_FIELDS.plugin.about,
    choices: Object.fromEntries(
      catalog.plugins
        .filter(isSpecialist)
        .map(({ builder, description }) => [builder.handle, description]),
    ),
  },
  action: EXECUTE_FIELDS.action,
  input: EXECUTE_FIELDS.input,
  step: EXECUTE_FIELDS.step,
});

// What an execute call acts on: the screen it opens, or the action it starts with its checked input,
// the project as it stands, the plan step the start does and where the action stands for that step;
// or why nothing starts.
async function executing(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<
  | { refused: string }
  | {
      screen: ScreenAction;
      input: Record<string, unknown>;
      waits: PlanViewChild[];
    }
  | { refused: string; heldBack: { step: string; plugin: string } }
  | {
      plugin: SpecialistPlugin;
      action: WorkflowAction | CheckAction;
      checked: unknown;
      stepId: string | undefined;
      ready: Readiness;
      waits: PlanViewChild[];
      settings: ResolvedPluginSettings | undefined;
    }
> {
  const asked = Execute(raw);
  if (asked instanceof type.errors)
    return {
      refused: wrongCall(
        "execute",
        "nothing was started",
        wrongFields(asked),
        executeFields(catalog),
      ),
    };
  const resolved = resolveAction(catalog, asked.plugin, asked.action);
  if ("refused" in resolved) return resolved;
  const { plugin, action } = resolved;
  if (isScreenAction(action) && action.heldBack)
    return { refused: heldBackScreen(action.name) };
  const work: WorkAdmission = { plugin: action.plugin, action: action.action };
  if (asked.step !== undefined) work.step = asked.step;
  const standing = await project.workStanding(work);
  if (!standing.admitted) {
    if (standing.ask === undefined) return { refused: standing.hint };
    return {
      refused: standing.hint,
      heldBack: { step: standing.ask, plugin: action.plugin },
    };
  }
  if (isScreenAction(action)) {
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
    return { screen: action, input: asked.input ?? {}, waits };
  }
  const state = await projectState(catalog, project);
  const checked = action.validate(asked.input ?? {});
  if (!checked.ok) return { refused: checked.text };
  const { plan } = state;
  const doing = stepsFor(action, checked.input, plan.steps);
  const declined = doing.find(isDeclined);
  if (declined) return { refused: stepDeclined(action.name, declined.title) };
  const open = doing.filter(({ finished }) => !finished);
  const asking = open.find(awaitsGoAhead);
  if (asking) return { refused: stepAwaitsGoAhead(action.name, asking.title) };
  // A step id is a hint for tying the run to the plan, never a reason to hold work back: one that
  // names none of the steps this start would do falls back to the one of them still open. Every open
  // step it would do holds it with its gate, so another step for the same work cannot slip past one.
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
    settings: standing.settings,
  };
}

function pauseOnScreen(
  screen: ScreenAction,
  input: ExecutePause["input"],
  resume: ExecutePause["resume"],
): ExecutePause {
  return { plugin: screen.plugin, action: screen.action, input, resume };
}

// The held-back screen asks the person to skip a plan step whose plugin is off, or to say what they
// want instead.
async function heldBackPause(
  catalog: Catalog,
  project: Project,
  held: { step: string; plugin: string },
) {
  const screen = catalog.screens.find(({ heldBack }) => heldBack);
  const settings = catalog.pluginSettings.get(held.plugin);
  if (screen === undefined || settings === undefined) return undefined;
  const input: HeldBackInput = {
    step: held.step,
    plugin: held.plugin,
    title: settings.title,
  };
  return (
    (await screenRefusal(catalog, project, screen, input)) ??
    pauseOnScreen(screen, input, "result")
  );
}

// An action held only by its wait on one earlier plan step opens what executing that step would:
// its screen with the step's input, or the held-back screen when its plugin is off. When that
// cannot open now, execute refuses as it would.
async function waitedScreen(
  catalog: Catalog,
  project: Project,
  waits: readonly PlanViewChild[],
) {
  const [step] = waits;
  if (waits.length !== 1 || step === undefined) return undefined;
  // The waited step's own wait opens first, so the person meets the plan's screens in order.
  const { steps } = await project.plan();
  const waitedId = effectiveAfter(step.after, standingOf(steps));
  const earlier = actionSteps(steps).filter(
    ({ id, finished }) => !finished && id === waitedId,
  );
  if (earlier.length > 0) return waitedScreen(catalog, project, earlier);
  const call = await executing(catalog, project, {
    plugin: step.plugin,
    action: step.action,
    input: step.input,
    step: step.id,
  });
  let pause: ExecutePause | string | undefined;
  if ("heldBack" in call)
    pause = await heldBackPause(catalog, project, call.heldBack);
  if ("screen" in call)
    pause =
      (await screenRefusal(catalog, project, call.screen, call.input)) ??
      pauseOnScreen(call.screen, call.input, "result");
  if (typeof pause === "string") return undefined;
  return pause;
}

// Whether a ready-made plan names action as its takeDown. A takeDown action provisions its plugin's
// credential only to start without it, not to make one, so it is not offered as a way to make it.
const takesDown = (catalog: Catalog, action: Action) =>
  catalog.plugins
    .filter(isReadyPlan)
    .some(
      ({ builder: { takeDown } }) =>
        takeDown?.plugin === action.plugin && takeDown.action === action.action,
    );

// The input an action takes to make these facts true: each templated fact it returns, such as
// "approved:{kinds}", fills its field with what each fact it makes names, as { kinds: ["build_plan"] }.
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

/**
 * What the person answers before an execute call goes on, or undefined when it runs as it is. A
 * screen opens, and the person's answer is the call's result; refusal text when it cannot be shown
 * for this input. A workflow action missing a key the person saves opens that key's form. One
 * missing a key its plugin's runs make is refused, because no form can give it. A workflow
 * action held only by its plan step's wait on the person's approval
 * opens the one screen that gives that approval, and starts once they answer it. When several
 * screens could give it, or its input cannot be told, execute refuses as it would. One held only
 * by its wait on an earlier screen step opens that step's screen.
 */
export async function executePause(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<ExecutePause | string | undefined> {
  const call = await executing(catalog, project, raw);
  if ("heldBack" in call) return heldBackPause(catalog, project, call.heldBack);
  if ("refused" in call) return undefined;
  if ("screen" in call) {
    const { screen, input } = call;
    const earlier = await waitedScreen(catalog, project, call.waits);
    if (earlier !== undefined) return earlier;
    return (
      (await screenRefusal(catalog, project, screen, input)) ??
      pauseOnScreen(screen, input, "result")
    );
  }
  const { plugin, action, ready } = call;
  if (!isWorkflowAction(action) || ready.own.length > 0) return undefined;
  // Only the credentials the started run binds hold it back, which for an agent are the ones its
  // tools use. A workflow that is not an agent may bind any of the plugin's credentials.
  let binds: readonly string[] | undefined;
  if (startsAgent(action.builder.start)) {
    const started = catalog.packages.get(action.workflow);
    if (started && "agent" in started) binds = started.agent.credentials;
  }
  const credentials = Object.entries(plugin.builder.credentials).filter(
    ([name]) => binds === undefined || binds.includes(name),
  );
  // A credential with notNeededWhile holds nothing back while that value is set, as for a target
  // that publishes without a key until the person keeps the app.
  const instead = credentials.flatMap(([, declaration]) => {
    const notNeededWhile = notNeededWhileOf(declaration);
    if (notNeededWhile === undefined) return [];
    return [notNeededWhile];
  });
  const set = await readValues(project, instead);
  const saved = await Promise.all(
    credentials.map(([name, declaration]) => {
      const notNeededWhile = notNeededWhileOf(declaration);
      return (
        (notNeededWhile !== undefined &&
          set[notNeededWhile] !== undefined &&
          set[notNeededWhile] !== null) ||
        project.hasCredential(credentialProvider(name))
      );
    }),
  );
  // A credential the plugin's runs make never opens a form. The action that provisions it starts
  // without it, and any other action waits until one of those has made it. A form for the person's
  // key comes first, because an action that makes a credential may still need that key to do it.
  const missing = credentials.filter(
    ([name], index) =>
      !saved[index] && !(action.builder.provisions ?? []).includes(name),
  );
  const held =
    missing.find(([, declaration]) => "screen" in declaration) ?? missing[0];
  if (held) {
    const [name, declaration] = held;
    if (!("screen" in declaration))
      return notProvisioned(
        action.name,
        declaration.about,
        plugin.actions
          .filter(isWorkflowAction)
          .filter(({ builder }) => builder.provisions?.includes(name))
          .filter((maker) => !takesDown(catalog, maker))
          .map((maker) => maker.name),
      );
    const form = catalog.screens.find(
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
  const awaited = ready.steps.flatMap(({ goAhead }) => goAhead);
  if (awaited.length === 0) return waitedScreen(catalog, project, call.waits);
  const approving = catalog.screens.filter((screen) =>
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

/**
 * Starts a specialist's workflow action, or runs a check, once its input, what it cannot work
 * without and the person's go-ahead hold. A screen never reaches here: the call pauses on it before
 * it runs. A ready-made plan is taken up with plan add, never here.
 */
export async function execute(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<Outcome> {
  const call = await executing(catalog, project, raw);
  if ("refused" in call) return { content: call.refused, isError: true };
  if ("screen" in call)
    throw new Error(
      `${call.screen.name} is a screen, which the call pauses on before it runs`,
    );
  const { action, stepId, ready } = call;
  const refused = requirementRefusal(catalog, action, ready);
  if (refused !== undefined) return { content: refused, isError: true };
  if (isCheckAction(action))
    return {
      content: JSON.stringify(await project.check(action, call.checked)),
    };
  const { reads = [], writes = [], presents } = action.builder;
  const role = catalog.packages.get(action.workflow)?.role;
  let canReadArtifact = false;
  if (role !== undefined) {
    const declaredRole = catalog.role(role);
    canReadArtifact =
      declaredRole !== undefined &&
      declaredRole.tools.includes("read_artifact");
  }
  let values = "";
  if (reads.length > 0)
    values = assignedValuesText(
      catalog.values,
      await project.values(reads),
      canReadArtifact,
    );
  if (writes.length > 0) {
    let reported: string[] = [];
    if (role !== undefined && offersReportValues(catalog, role))
      reported = modelWrites(catalog.values, writes);
    const byTools = writes.filter((name) => !reported.includes(name));
    if (reported.length > 0) values += writesText(catalog.values, reported);
    if (byTools.length > 0) values += savedByToolsText(byTools);
  }
  if (call.settings !== undefined && catalog.pluginSettings.has(action.plugin))
    for (const line of settingsLines(catalog, call.settings, action.plugin))
      values += "\n\n" + line;
  const started = await project.start(action, call.checked, values, stepId);
  const result: Result = {
    started: true,
    plugin: action.plugin,
    action: action.action,
    runs: started.runs,
  };
  if (started.notStarted.length > 0) result.notStarted = started.notStarted;
  if (presents)
    result.presents = presents.map((name) => `${action.plugin} ${name}`);
  const advice = stepAdvice(ready.steps, makersIn(catalog), catalog.factText);
  if (advice !== "") result.advice = advice;
  return { content: JSON.stringify(result) };
}

export const ended = (run: Run) =>
  run.status !== "deployed" && run.status !== "running";

function wrongRunsCall(wrong: Problem[]): Outcome {
  return {
    content: wrongCall("runs", "nothing was done", wrong, RUNS_FIELDS),
    isError: true,
  };
}

export async function manageRuns(
  project: Project,
  raw: unknown,
): Promise<Outcome> {
  const asked = Runs(raw);
  if (asked instanceof type.errors) return wrongRunsCall(wrongFields(asked));
  if (asked.operation === "stop" && asked.runIds === undefined)
    return wrongRunsCall([
      { field: "runIds", problem: "stop needs the runs to stop" },
    ]);
  const runs = await project.runs();
  if (asked.operation === "list") return { content: JSON.stringify({ runs }) };
  const named = asked.runIds ?? [];
  const unknown = named.filter(
    (runId) => !runs.some((run) => run.runId === runId),
  );
  if (unknown.length > 0)
    return {
      content: unknownRuns(unknown, runs),
      isError: true,
    };
  const live = runs.filter((run) => named.includes(run.runId) && !ended(run));
  for (const run of live) await project.stop(run.runId);
  return {
    content: JSON.stringify({
      stopped: live.map(({ runId }) => runId),
      alreadyEnded: runs
        .filter((run) => named.includes(run.runId) && ended(run))
        .map(({ runId, status }) => ({ runId, status })),
    }),
  };
}

// What is wrong with a call before the plan is read: a field its operation does not take, one it
// needs, or a ready-made plan the catalog does not have.
// The installed ready-made plan a call names, if it names one.
function readyPlanNamed(catalog: Catalog, name: string | undefined) {
  if (name === undefined) return undefined;
  const named = catalog.installed(name);
  if (!named || !isReadyPlan(named)) return undefined;
  return named;
}

function planCallProblems(catalog: Catalog, asked: PlanCall) {
  const { operation } = asked;
  const wrong: Problem[] = Object.keys(asked)
    .filter(
      (field) =>
        field !== "operation" && !PLAN_TAKES[operation].includes(field),
    )
    .map((field) => ({ field, problem: `${operation} takes no ${field}` }));
  if (operation === "set" && asked.steps === undefined)
    wrong.push({
      field: "steps",
      problem: "set needs the steps the plan holds",
    });
  if (operation === "remove" && asked.stepIds === undefined)
    wrong.push({
      field: "stepIds",
      problem: "remove needs the steps to take out",
    });
  if (
    operation === "add" &&
    (asked.steps === undefined) === (asked.plan === undefined)
  )
    wrong.push({
      field: "steps",
      problem: "add needs either steps or plan, and not both",
    });
  if (asked.after !== undefined && asked.before !== undefined)
    wrong.push({
      field: "before",
      problem: "add takes either after or before, and not both",
    });
  if (
    asked.plan !== undefined &&
    readyPlanNamed(catalog, asked.plan) === undefined
  )
    wrong.push({
      field: "plan",
      problem: `${JSON.stringify(asked.plan)} is not an installed ready-made plan`,
    });
  return wrong;
}

// What is wrong with the step ids a call names, against the plan as saved.
function planIdProblems(
  asked: PlanCall,
  saved: readonly PlanViewStep[],
  adding: readonly PlanStepWrite[],
) {
  const children = [];
  for (const step of saved) if ("steps" in step) children.push(...step.steps);
  const all = [...saved, ...children];
  const ids = stepIds(saved);
  let listed = `the plan's steps: ${all.map(({ id, title }) => `${id} (${title})`).join(", ")}`;
  if (all.length === 0) listed = "the plan has no steps yet";
  const wrong: Problem[] = [];
  const unknown = (asked.stepIds ?? []).filter((id) => !ids.includes(id));
  if (unknown.length > 0)
    wrong.push({
      field: "stepIds",
      problem: `${unknown.join(", ")} not in the plan; ${listed}`,
    });
  for (const field of ["after", "before"] as const) {
    const named = asked[field];
    if (named === undefined) continue;
    if (!ids.includes(named))
      wrong.push({ field, problem: `${named} is not in the plan; ${listed}` });
    else if (
      children.some(({ id }) => id === named) &&
      adding.some((step) => "steps" in step)
    )
      wrong.push({
        field,
        problem: `${named} is held by another step, so what goes ${field} it cannot hold steps; name the step that holds it`,
      });
  }
  return wrong;
}

// A step the call names, new to the plan.
function childOf({
  title,
  plugin,
  action,
  input,
  askFirst = false,
  optional,
  approval,
}: PlanChildInput): PlanChildWrite {
  const child: PlanChildWrite = { title, plugin, action, input, askFirst };
  if (optional) child.optional = optional;
  if (approval) child.approval = approval;
  return child;
}
function newStep(
  step: PlanChildInput | { title: string; steps: PlanChildInput[] },
): PlanStepWrite {
  if (!("steps" in step)) return childOf(step);
  return { title: step.title, steps: step.steps.map(childOf) };
}

// A ready-made plan as one group holding its steps, each with whether the person may decline it,
// its gate as the plan's step says, marked with the plan's handle so the project follows it.
function readyPlanStep({
  builder,
  description,
}: ReadyPlanPlugin): PlanGroupWrite {
  // A step another waits for gets its id here, so the stored plan can name it.
  const key = ({ plugin, action }: { plugin: string; action: string }) =>
    `${plugin} ${action}`;
  const waited = new Map<string, string>();
  for (const { after } of builder.steps)
    if (after) waited.set(key(after), crypto.randomUUID().slice(0, 12));
  const children = builder.steps.map((step) => {
    const child = childOf({
      title: step.title ?? `${step.plugin} ${step.action}`,
      plugin: step.plugin,
      action: step.action,
      input: step.input ?? {},
      optional: step.optional ?? false,
    });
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

// The plan as the model reads it, without the finished marks: each step's state already says it.
function planForModel(saved: { steps: readonly PlanViewStep[] }) {
  const steps = new Set<unknown>([...saved.steps, ...actionSteps(saved.steps)]);
  return JSON.stringify(
    saved,
    function (this: unknown, key: string, value: unknown) {
      if (key === "finished" && steps.has(this)) return undefined;
      return value;
    },
  );
}

// The plan as it stands, and once only optional steps are left unstarted, what is owed on them.
async function planAnswer(
  saved: { steps: readonly PlanViewStep[] },
  project: Project,
) {
  const steps = actionSteps(saved.steps);
  const answer = `${planForModel(saved)}\n\n${PLAN_STEP_REMINDER}`;
  // Only a step that can start is offered: execute refuses a waiting one.
  const optionalToOffer = steps.filter(
    (step) => step.optional && step.state === "not_started",
  );
  if (optionalToOffer.length === 0 || steps.some(isLeftToDo)) return answer;
  const { asksApprovals } = await project.state();
  return `${answer}\n\n${optionalLeft(
    optionalToOffer.map(({ title }) => title),
    asksApprovals,
  )}`;
}

/**
 * The project's plan: shown, replaced, added to or taken from. A change is saved whole, each saved
 * step under its id, and answers with the plan as it then stands; a plan the catalog refuses is not
 * saved, and the refusal names the step. The project follows the ready-made plans whose groups the
 * saved plan holds, and no others.
 */
export async function managePlan(
  catalog: Catalog,
  project: Project,
  raw: unknown,
): Promise<Outcome> {
  const asked = Plan(raw);
  if (asked instanceof type.errors)
    return wrongPlanCall(catalog, wrongFields(asked));
  const wrong = planCallProblems(catalog, asked);
  if (wrong.length > 0) return wrongPlanCall(catalog, wrong);
  if (asked.operation === "show")
    return { content: await planAnswer(await project.plan(), project) };
  const readyPlan = readyPlanNamed(catalog, asked.plan);
  const ends = readyPlan?.builder.ends;
  if (
    readyPlan &&
    ends !== undefined &&
    (await project.state()).facts.has(ends)
  )
    return {
      content: readyPlanDone(readyPlan.builder.handle, ends, catalog.factText),
    };
  let steps = (asked.steps ?? []).map(newStep);
  let previous: ReadonlyMap<string, PlanViewChild> | undefined;
  if (asked.operation !== "set") {
    const { steps: saved } = await project.plan();
    previous = new Map(actionSteps(saved).map((step) => [step.id, step]));
    if (
      readyPlan &&
      readyPlanGroups(saved).some(
        ({ plan }) => plan === readyPlan.builder.handle,
      )
    )
      return { content: readyPlanFollowing(readyPlan.builder.handle) };
    let adding: readonly PlanStepWrite[] = steps;
    if (readyPlan) adding = [readyPlanStep(readyPlan)];
    const wrongIds = planIdProblems(asked, saved, adding);
    if (wrongIds.length > 0) return wrongPlanCall(catalog, wrongIds);
    steps = saved.map(toWriteStep);
    if (asked.operation === "add") insertSteps(steps, adding, asked);
    else removeSteps(steps, asked.stepIds ?? []);
  }
  const refused =
    planRefusal(catalog, steps, previous) ??
    selfBlockingGate(catalog, steps, await projectState(catalog, project));
  if (refused) return { content: refused.text, isError: true };
  await project.savePlan(steps);
  const saved = await project.plan();
  await project.setFollowing(
    readyPlanGroups(saved.steps).map(({ plan }) => plan),
  );
  const plan = await planAnswer(saved, project);
  if (!readyPlan) return { content: plan };
  // The coordinator reads the guidance of the ready-made plan it added and where each step stands.
  const state = await projectState(catalog, project);
  const others = state.following
    .filter((other) => other !== readyPlan)
    .map(({ builder }) => builder.handle);
  return {
    content: `${plan}\n\n${readyPlanFollowed(
      readyPlan.builder.handle,
      others,
      readyPlan.guidance,
      stepsOf(catalog, readyPlan, state),
    )}`,
  };
}
