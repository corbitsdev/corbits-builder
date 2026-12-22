import { assert, choice, g, generated, host, test } from "@anomaly/tear/mbt";
import { bindIntents, type Fact } from "../../packages/plugin/src/index.ts";
import type { PlanViewStep } from "../../packages/schemas/src/plan.ts";
import {
  CATALOG,
  isDirectorAction,
  isDirectorPlugin,
  isReadyPlan,
  isSurfaceAction,
  loadCatalog,
  PLUGINS_FOLDER,
  type DirectorAction,
} from "../../apps/server/src/plugins/catalog.ts";
import {
  readPluginFolder,
  type Found,
} from "../../apps/server/src/plugins/declarations.ts";
import type { Project } from "../../apps/server/src/plugins/discover.ts";
import {
  execute,
  executePause,
} from "../../apps/server/src/plugins/execute.ts";

const INSTALLED_FOUND = await readPluginFolder(PLUGINS_FOLDER);

const SURFACE_ACTIONS = CATALOG.surfaces.map((surface) => ({
  plugin: surface.plugin,
  action: surface.action,
}));

const READY_PLANS = CATALOG.plugins
  .filter(isReadyPlan)
  .map((plan) => plan.builder.handle);

const INTENT_ACTIONS = CATALOG.intents.map((intent) => ({
  plugin: intent.plugin,
  action: intent.action,
}));

const CREDENTIALED_ACTIONS = [
  {
    plugin: "cloudflare",
    action: "publish",
    credential: "cloudflare",
    screen: "account",
  },
  {
    plugin: "digitalocean",
    action: "publish",
    credential: "digitalocean",
    screen: "account",
  },
  {
    plugin: "server",
    action: "publish",
    credential: "server",
    screen: "connect",
  },
] as const;

const DECLINABLE_DIRECTOR_ACTIONS = CATALOG.actions
  .filter(isDirectorAction)
  .filter((action) => action.validate({}).ok)
  .map((action) => ({ plugin: action.plugin, action: action.action }));

type DuplicateKind = "handle" | "value" | "fact";

type DispatchAction =
  | { readonly kind: "toggle-credential"; readonly name: string }
  | { readonly kind: "toggle-fact"; readonly fact: Fact }
  | { readonly kind: "probe-surface"; readonly index: number }
  | { readonly kind: "probe-ready-plan"; readonly index: number }
  | {
      readonly kind: "probe-declined-step";
      readonly index: number;
      readonly targetKind: "director" | "surface";
    }
  | { readonly kind: "probe-credential-pause"; readonly index: number }
  | {
      readonly kind: "probe-invalid-intent";
      readonly index: number;
      readonly payloadKind: "null" | "number" | "bad-object";
    }
  | {
      readonly kind: "probe-bind-intents";
      readonly index: number;
      readonly tag: string;
    }
  | {
      readonly kind: "probe-duplicate-catalog";
      readonly duplicateKind: DuplicateKind;
    };

type DispatchApp = {
  credentials: Set<string>;
  facts: Set<Fact>;
  values: Map<string, unknown>;
  steps: PlanViewStep[];
  startedRuns: number;
  intentMutations: number;
  violations: string[];
  checks: {
    surfacePause: number;
    surfaceExecuteThrow: number;
    readyPlanError: number;
    declinedError: number;
    credentialRerun: number;
    invalidIntentRejected: number;
    bindIntentsPreserved: number;
    duplicateCatalogRejected: number;
  };
};

type DispatchSnapshot = {
  readonly credentials: readonly string[];
  readonly facts: readonly string[];
  readonly startedRuns: number;
  readonly intentMutations: number;
  readonly violations: readonly string[];
  readonly protectedValuesValid: boolean;
  readonly actionPartitionValid: boolean;
  readonly directorPluginCount: number;
  readonly checks: DispatchApp["checks"];
};

function makeProject(app: DispatchApp): Project {
  return {
    appStarters: new Map(),
    async state() {
      return {
        facts: new Set(app.facts),
        personFacts: new Set<Fact>(),
        approvalGates: { design: false, build: false },
      };
    },
    async values(names) {
      const result: Record<string, unknown> = {};
      for (const name of names) {
        result[name] = app.values.has(name) ? app.values.get(name) : null;
      }
      return result;
    },
    async working() {
      return [];
    },
    heldBack(runIds) {
      return `Held back by ${runIds}`;
    },
    async deploy({ workflow }) {
      app.startedRuns += 1;
      return { runId: `run-${workflow}-${String(app.startedRuns)}` };
    },
    async startTogether() {
      return [];
    },
    async startConcepts() {
      return [];
    },
    async following() {
      return [];
    },
    async start(action: DirectorAction) {
      app.startedRuns += 1;
      return {
        runs: [{ runId: `run-${action.plugin}-${String(app.startedRuns)}` }],
        notStarted: [],
      };
    },
    async plan() {
      return { steps: app.steps };
    },
    async hasCredential(name) {
      return app.credentials.has(name);
    },
    async workStanding() {
      return { admitted: true };
    },
  };
}

function cloneFound(
  source: Found,
  folder: string,
  overrides: Record<string, unknown>,
): Found {
  return {
    ...source,
    folder,
    manifest: {
      ...(source.manifest as Record<string, unknown>),
      ...overrides,
    },
  };
}

function verifyProtectedValues(): boolean {
  if (
    CATALOG.protectedValues.has("publish.holding") ||
    CATALOG.protectedValues.has("publish.release")
  ) {
    return false;
  }
  const expectedSurfaceWrites = [
    "publish.plan",
    "publish.go-ahead",
    "publish.take-down",
    "cloudflare.terms",
    "digitalocean.choice",
    "stakeholder-approvals.rounds",
    "layout.navigation",
    "layout.records",
    "layout.details",
    "design.theme",
    "design.tokens",
    "design.sliders",
    "design.overrides",
  ];
  for (const value of expectedSurfaceWrites) {
    if (!CATALOG.protectedValues.has(value)) return false;
  }
  return true;
}

function verifyActionPartition(): boolean {
  for (const action of CATALOG.actions) {
    if (isSurfaceAction(action) === isDirectorAction(action)) return false;
  }
  for (const surface of CATALOG.surfaces) {
    if (!isSurfaceAction(surface)) return false;
  }
  return true;
}

const PROTECTED_VALUES_VALID = verifyProtectedValues();
const ACTION_PARTITION_VALID = verifyActionPartition();
const DIRECTOR_PLUGIN_COUNT = CATALOG.plugins.filter(isDirectorPlugin).length;

async function probeSurface(app: DispatchApp, project: Project, index: number) {
  const target = SURFACE_ACTIONS[index % SURFACE_ACTIONS.length];
  if (!target) return;
  app.steps = [];

  const pause = await executePause(CATALOG, project, {
    plugin: target.plugin,
    action: target.action,
    input: {},
  });
  if (pause === undefined) {
    app.violations.push(
      `executePause returned undefined for surface ${target.plugin} ${target.action}`,
    );
  } else {
    app.checks.surfacePause += 1;
  }

  let threw = false;
  try {
    await execute(CATALOG, project, {
      plugin: target.plugin,
      action: target.action,
      input: {},
    });
  } catch {
    threw = true;
  }
  if (!threw) {
    app.violations.push(
      `execute() did not throw for surface ${target.plugin} ${target.action}`,
    );
  } else {
    app.checks.surfaceExecuteThrow += 1;
  }
}

async function probeDeclinedStep(
  app: DispatchApp,
  project: Project,
  index: number,
  targetKind: "director" | "surface",
) {
  const list =
    targetKind === "director" ? DECLINABLE_DIRECTOR_ACTIONS : SURFACE_ACTIONS;
  const target = list[index % list.length];
  if (!target) return;
  const runsBefore = app.startedRuns;
  app.steps = [
    {
      id: "declined-1",
      title: `Declined ${target.plugin} ${target.action}`,
      plugin: target.plugin,
      action: target.action,
      input: {},
      askFirst: false,
      declined: { by: "person", at: "2026-01-01T00:00:00.000Z" },
      state: "skipped",
      finished: true,
      kind: targetKind,
    },
  ];
  const outcome = await execute(CATALOG, project, {
    plugin: target.plugin,
    action: target.action,
    input: {},
  });
  app.steps = [];
  if (outcome.isError !== true || app.startedRuns !== runsBefore) {
    app.violations.push(
      `Declined ${targetKind} step ${target.plugin} ${target.action} was not refused cleanly`,
    );
  } else {
    app.checks.declinedError += 1;
  }
}

async function probeCredentialPause(
  app: DispatchApp,
  project: Project,
  index: number,
) {
  const target = CREDENTIALED_ACTIONS[index % CREDENTIALED_ACTIONS.length];
  if (!target) return;
  const hadCred = app.credentials.has(target.credential);
  const hadAppExists = app.facts.has("app_exists");
  app.credentials.delete(target.credential);
  app.facts.add("app_exists");
  app.steps = [];

  const pause = await executePause(CATALOG, project, {
    plugin: target.plugin,
    action: target.action,
    input: {},
  });

  if (hadCred) app.credentials.add(target.credential);
  if (!hadAppExists) app.facts.delete("app_exists");

  if (
    typeof pause !== "object" ||
    pause === null ||
    pause.resume !== "rerun" ||
    pause.plugin !== target.plugin ||
    pause.action !== target.screen
  ) {
    app.violations.push(
      `Missing credential for ${target.plugin} ${target.action} returned ${JSON.stringify(pause)} instead of rerun pause on ${target.screen}`,
    );
  } else {
    app.checks.credentialRerun += 1;
  }
}

async function probeBindIntents(app: DispatchApp, index: number, tag: string) {
  const intent = CATALOG.intents[index % CATALOG.intents.length];
  if (!intent) return;
  const recorded: {
    name: string;
    payload: Record<string, unknown> | undefined;
  }[] = [];
  const intentMap = { [intent.action]: intent.definition };
  const bound = bindIntents(intentMap, async (name, payload) => {
    recorded.push({ name, payload });
    return true;
  });
  const expectedPayload = { marker: tag, index };
  const caller = bound[intent.action];
  if (caller === undefined) {
    app.violations.push(`bindIntents omitted intent ${intent.action}`);
    return;
  }
  await caller(expectedPayload);
  const [first] = recorded;
  if (
    recorded.length !== 1 ||
    first?.name !== intent.action ||
    first.payload?.marker !== expectedPayload.marker ||
    first.payload?.index !== expectedPayload.index
  ) {
    app.violations.push(
      `bindIntents altered name or payload for ${intent.action}`,
    );
  } else {
    app.checks.bindIntentsPreserved += 1;
  }
}

async function probeDuplicateCatalog(
  app: DispatchApp,
  duplicateKind: DuplicateKind,
) {
  let rejected = false;
  try {
    if (duplicateKind === "handle") {
      const first = INSTALLED_FOUND[0];
      if (first !== undefined) {
        await loadCatalog([
          first,
          cloneFound(first, `${first.folder}-dup`, {}),
        ]);
      }
    } else if (duplicateKind === "value") {
      const withValues = INSTALLED_FOUND.find((each) => {
        const values = (each.manifest as { values?: Record<string, unknown> })
          .values;
        return values !== undefined && Object.keys(values).length > 0;
      });
      if (withValues !== undefined) {
        await loadCatalog([
          ...INSTALLED_FOUND,
          cloneFound(withValues, "values-dup", {
            handle: "values-dup",
            facts: {},
            actions: {},
            agents: {},
            credentials: {},
            plans: [],
          }),
        ]);
      }
    } else {
      const withFacts = INSTALLED_FOUND.find((each) => {
        const facts = (each.manifest as { facts?: Record<string, unknown> })
          .facts;
        return facts !== undefined && Object.keys(facts).length > 0;
      });
      if (withFacts !== undefined) {
        await loadCatalog([
          ...INSTALLED_FOUND,
          cloneFound(withFacts, "facts-dup", {
            handle: "facts-dup",
            values: {},
            actions: {},
            agents: {},
            credentials: {},
            plans: [],
          }),
        ]);
      }
    }
  } catch {
    rejected = true;
  }
  if (!rejected) {
    app.violations.push(
      `loadCatalog failed to reject duplicate ${duplicateKind}`,
    );
  } else {
    app.checks.duplicateCatalogRejected += 1;
  }
}

const catalogHost = host<
  DispatchApp,
  DispatchAction,
  { ok: true },
  DispatchSnapshot
>({
  open() {
    return {
      credentials: new Set<string>(),
      facts: new Set<Fact>(["app_exists"]),
      values: new Map<string, unknown>(),
      steps: [],
      startedRuns: 0,
      intentMutations: 0,
      violations: [],
      checks: {
        surfacePause: 0,
        surfaceExecuteThrow: 0,
        readyPlanError: 0,
        declinedError: 0,
        credentialRerun: 0,
        invalidIntentRejected: 0,
        bindIntentsPreserved: 0,
        duplicateCatalogRejected: 0,
      },
    };
  },

  async act(app, action) {
    const project = makeProject(app);

    if (action.kind === "toggle-credential") {
      if (app.credentials.has(action.name)) app.credentials.delete(action.name);
      else app.credentials.add(action.name);
      return { ok: true };
    }

    if (action.kind === "toggle-fact") {
      if (app.facts.has(action.fact)) app.facts.delete(action.fact);
      else app.facts.add(action.fact);
      return { ok: true };
    }

    if (action.kind === "probe-surface") {
      await probeSurface(app, project, action.index);
      return { ok: true };
    }

    if (action.kind === "probe-ready-plan") {
      const handle = READY_PLANS[action.index % READY_PLANS.length];
      if (!handle) return { ok: true };
      const outcome = await execute(CATALOG, project, {
        plugin: handle,
        action: "run",
      });
      if (outcome.isError !== true) {
        app.violations.push(
          `execute() on ready-made plan ${handle} did not return isError: true`,
        );
      } else {
        app.checks.readyPlanError += 1;
      }
      return { ok: true };
    }

    if (action.kind === "probe-declined-step") {
      await probeDeclinedStep(app, project, action.index, action.targetKind);
      return { ok: true };
    }

    if (action.kind === "probe-credential-pause") {
      await probeCredentialPause(app, project, action.index);
      return { ok: true };
    }

    if (action.kind === "probe-invalid-intent") {
      const intent = CATALOG.intents[action.index % CATALOG.intents.length];
      if (!intent) return { ok: true };
      const badPayload =
        action.payloadKind === "null"
          ? null
          : action.payloadKind === "number"
            ? 42
            : { __invalid_mbt_field__: true };
      const mutationsBefore = app.intentMutations;
      const result = intent.validate(badPayload);
      if (result.ok || app.intentMutations !== mutationsBefore) {
        app.violations.push(
          `Invalid intent payload unexpectedly validated for ${intent.plugin} ${intent.action}`,
        );
      } else {
        app.checks.invalidIntentRejected += 1;
      }
      return { ok: true };
    }

    if (action.kind === "probe-bind-intents") {
      await probeBindIntents(app, action.index, action.tag);
      return { ok: true };
    }

    await probeDuplicateCatalog(app, action.duplicateKind);
    return { ok: true };
  },

  observe(app) {
    return {
      credentials: [...app.credentials].sort(),
      facts: [...app.facts].sort(),
      startedRuns: app.startedRuns,
      intentMutations: app.intentMutations,
      violations: [...app.violations],
      protectedValuesValid: PROTECTED_VALUES_VALID,
      actionPartitionValid: ACTION_PARTITION_VALID,
      directorPluginCount: DIRECTOR_PLUGIN_COUNT,
      checks: { ...app.checks },
    };
  },
});

export default test<DispatchAction, undefined, { catalog: typeof catalogHost }>(
  {
    id: "plugin-catalog-dispatch",
    description:
      "Verifies real 10-plugin CATALOG protectedValues, surface/plan/declined/credential dispatch, intent validation + bindIntents, and duplicate fail-closed loadCatalog.",
    maxSteps: 30,
    hosts: { catalog: catalogHost },

    choices() {
      return [
        generated(
          "probe-surface",
          g.object({
            kind: "probe-surface" as const,
            index: g.int(0, Math.max(0, SURFACE_ACTIONS.length - 1)),
          }),
          4,
        ),
        generated(
          "probe-ready-plan",
          g.object({
            kind: "probe-ready-plan" as const,
            index: g.int(0, Math.max(0, READY_PLANS.length - 1)),
          }),
          3,
        ),
        generated(
          "probe-declined-step",
          g.object({
            kind: "probe-declined-step" as const,
            index: g.int(
              0,
              Math.max(
                0,
                Math.max(
                  DECLINABLE_DIRECTOR_ACTIONS.length,
                  SURFACE_ACTIONS.length,
                ) - 1,
              ),
            ),
            targetKind: g.element<"director" | "surface">([
              "director",
              "surface",
            ]),
          }),
          3,
        ),
        generated(
          "probe-credential-pause",
          g.object({
            kind: "probe-credential-pause" as const,
            index: g.int(0, CREDENTIALED_ACTIONS.length - 1),
          }),
          3,
        ),
        generated(
          "probe-invalid-intent",
          g.object({
            kind: "probe-invalid-intent" as const,
            index: g.int(0, Math.max(0, INTENT_ACTIONS.length - 1)),
            payloadKind: g.element<"null" | "number" | "bad-object">([
              "null",
              "number",
              "bad-object",
            ]),
          }),
          3,
        ),
        generated(
          "probe-bind-intents",
          g.object({
            kind: "probe-bind-intents" as const,
            index: g.int(0, Math.max(0, INTENT_ACTIONS.length - 1)),
            tag: g.alphanumeric({ minLen: 1, maxLen: 10 }),
          }),
          3,
        ),
        generated(
          "probe-duplicate-catalog",
          g.object({
            kind: "probe-duplicate-catalog" as const,
            duplicateKind: g.element<DuplicateKind>([
              "handle",
              "value",
              "fact",
            ]),
          }),
          2,
        ),
        generated(
          "toggle-credential",
          g.object({
            kind: "toggle-credential" as const,
            name: g.element(["cloudflare", "digitalocean", "server"]),
          }),
          1,
        ),
        choice({ kind: "toggle-fact" as const, fact: "app_exists" }, 1),
      ];
    },

    act(w, action) {
      w.hosts.catalog.send(action);
    },

    check(w) {
      const snap = w.snapshots.catalog;
      assert(
        snap.directorPluginCount === 10,
        "ten-real-plugins-loaded",
        `Expected 10 real director plugins, found ${String(snap.directorPluginCount)}`,
      );
      assert(
        snap.protectedValuesValid,
        "protected-values-invariant",
        "CATALOG.protectedValues missed a surface write or included an intent-only record",
      );
      assert(
        snap.actionPartitionValid,
        "action-partition-invariant",
        "CATALOG action predicates isDirectorAction and isSurfaceAction were not disjoint",
      );
      assert(
        snap.violations.length === 0,
        "no-dispatch-violations",
        `Violations: ${snap.violations.join("; ")}`,
      );
    },
  },
);
