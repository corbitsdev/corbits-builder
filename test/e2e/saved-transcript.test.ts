import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  model,
  modelOffering,
  tenant,
  workflowRun,
  workflowRunLaunchSpec,
} from "@intx/db/schema";
import {
  createAgentRepoStore,
  WORKFLOW_RUN_REF,
  workflowRunRepoIdForAddress,
  workflowRunStepSeedPath,
} from "@intx/hub-sessions";
import type { StepStateSnapshot } from "@intx/types/step-state-snapshot";
import { loadHubSigningKey } from "@corbits-builder/hub/signing-key";
import { INSTALLED_WORKFLOWS_KEY } from "@corbits-builder/schemas/installed-workflows";
import { startInProcessHub } from "./support/in-process-hub.ts";

type Person = { tenantId: string; principalId: string };
type Workflow = { name: string; role: string };

const CODER: Workflow = { name: "coder", role: "coder" };
// Two workflows that play one role.
const BUILD_PLAN: Workflow = { name: "writer-build-plan", role: "writer" };
const DOCUMENT: Workflow = { name: "writer-document", role: "writer" };
const VERSION = "1.0.0";
const MODEL = "recorded-replay";
// A window with room for the whole of CHANGE, and one too small for it once the model's output
// and prompt have theirs.
const ROOMY = { contextWindow: 400_000, maxOutputTokens: 128_000 };
const SMALL = { contextWindow: 1_200, maxOutputTokens: 1_000 };
const LONG = "x".repeat(4_000);
// One finished change: the assignment, a file written, what the write returned and the report.
const CHANGE: StepStateSnapshot = {
  version: 1,
  turns: [
    {
      role: "user",
      content: [{ type: "text", text: "Change the font." }],
      timestamp: 1,
    },
    {
      role: "assistant",
      model: "recorded-replay",
      content: [
        {
          type: "tool_call",
          id: "write",
          name: "write_file",
          arguments: { path: "src/app.ts", content: LONG },
        },
      ],
      timestamp: 2,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "write",
          content: [{ type: "text", text: LONG }],
        },
      ],
      timestamp: 3,
    },
    {
      role: "assistant",
      model: "recorded-replay",
      content: [{ type: "text", text: "The font is changed." }],
      timestamp: 4,
    },
  ],
  tokenUsage: {
    input: 9_000,
    output: 700,
    cacheRead: 0,
    cacheWrite: 0,
    thinking: 0,
  },
  connectorState: null,
};

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

const packageOf = (workflow: Workflow) =>
  `@corbits-builder/${workflow.name}-native`;

// The project runs these workflows' packages at this version, on a model of the person's own with
// this window.
async function install(
  person: Person,
  workflows: readonly Workflow[],
  version = VERSION,
  window = ROOMY,
) {
  const settings = `/api/tenants/${person.tenantId}/settings`;
  const { id } = await hub.json<{ id: string }>(
    hub.call("POST", `${settings}/custom-providers`, {
      name: "Recorded",
      models: [{ id: MODEL, label: "Recorded", ...window }],
      connection: {
        api: "openai-compatible",
        baseURL: "http://127.0.0.1:1/v1",
        secret: `fake-${randomUUID()}`,
      },
    }),
  );
  const { providers } = await hub.json<{
    providers: { id: string; connections: { id: string }[] }[];
  }>(hub.call("GET", `${settings}/models`));
  const connection = providers.find((provider) => provider.id === id)
    ?.connections[0];
  if (!connection) throw new Error("no_connection_for_custom_provider");
  const modelId = `mdl_${randomUUID()}`;
  const offeringId = `mof_${randomUUID()}`;
  await hub.db
    .insert(model)
    .values({ id: modelId, tenantId: person.tenantId, canonicalName: MODEL });
  await hub.db.insert(modelOffering).values({
    id: offeringId,
    tenantId: person.tenantId,
    modelId,
    providerId: connection.id,
    priority: 0,
  });
  await hub.db
    .update(tenant)
    .set({
      config: {
        [INSTALLED_WORKFLOWS_KEY]: {
          schemaVersion: 3,
          packages: Object.fromEntries(
            workflows.map((workflow) => [
              workflow.name,
              {
                source: {
                  kind: "asset",
                  assetId: "asset",
                  package: { format: "tarball" },
                },
                entry: "index.ts",
                pin: `${packageOf(workflow)}@${version}`,
                sourceOfferingIds: [offeringId],
                defaultSourceOfferingId: offeringId,
              },
            ]),
          ),
        },
      },
    })
    .where(eq(tenant.id, person.tenantId));
}

// A run of the workflow's package that was stopped.
async function stopped(person: Person, workflow: Workflow) {
  const run = await hub.seedRun(person, workflow.role);
  await hub.db
    .update(workflowRunLaunchSpec)
    .set({
      frozenApprovalBundle: {
        projection: {
          steps: { work: { agent: { tags: { role: workflow.role } } } },
        },
        closure: {
          topLevel: [{ name: packageOf(workflow), version: VERSION }],
        },
      },
    })
    .where(eq(workflowRunLaunchSpec.anchorRunId, run.id));
  return run;
}

// A run of the workflow's package that completed, with the state the hub holds for its step.
async function completed(
  person: Person,
  state: StepStateSnapshot,
  workflow = CODER,
) {
  const run = await stopped(person, workflow);
  await hub.db
    .update(workflowRun)
    .set({ status: "completed", cancellationReason: null })
    .where(eq(workflowRun.id, run.id));
  const { repoStore } = createAgentRepoStore({
    dataDir: hub.dataDir,
    signingKey: await loadHubSigningKey(hub.dataDir),
  });
  await repoStore.writeTree(
    { kind: "hub" },
    workflowRunRepoIdForAddress(`${run.id}@${person.tenantId}.test`),
    WORKFLOW_RUN_REF,
    {
      files: {
        [workflowRunStepSeedPath(run.id, "work")]: JSON.stringify(state),
      },
      message: "Seed the run's state",
    },
  );
  return run;
}

// What the hub answers a caller who asks what the project's next run of the workflow starts from.
function saved(
  path: string,
  workflow = CODER,
  credentials?: Record<string, string>,
) {
  return hub.json<{ stepState?: Record<string, StepStateSnapshot> }>(
    hub.call(
      "GET",
      `${path}/saved-transcripts/${workflow.name}`,
      undefined,
      credentials,
    ),
  );
}

test("the coordinator gets the last completed coder's conversation, shortened, to start the next coder from", async () => {
  const { projectId, person, path } = await hub.seedProject("Carried on");
  await install(person, [CODER]);
  await completed(person, CHANGE);
  const coordinator = await hub.seedCoordinator(person, projectId);

  const { stepState } = await saved(path, CODER, coordinator);

  const state = stepState?.["work"];
  if (!state) throw new Error("no_step_state_for_work");
  expect(state.turns.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "user",
    "assistant",
  ]);
  expect(JSON.stringify(state.turns)).not.toContain(LONG);
  expect(state.turns.at(-1)?.content).toEqual([
    { type: "text", text: "The font is changed." },
  ]);
  expect(state.tokenUsage).toEqual({
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    thinking: 0,
  });
  expect(state.connectorState).toBeNull();
});

test("a coder on another package version starts fresh", async () => {
  const { person, path } = await hub.seedProject("Package changed");
  await completed(person, CHANGE);
  await install(person, [CODER], "2.0.0");

  expect(await saved(path)).toEqual({});
});

test("a coder starts fresh when the saved conversation names another model, or none, on an assistant turn", async () => {
  const { person, path } = await hub.seedProject("Model changed");
  await install(person, [CODER]);
  const work = CHANGE.turns.slice(0, 3);
  const report = {
    role: "assistant" as const,
    content: [{ type: "text" as const, text: "The font is changed." }],
    timestamp: 4,
  };

  await completed(person, {
    ...CHANGE,
    turns: [...work, { ...report, model: "another-model" }],
  });
  expect(await saved(path)).toEqual({});
  await completed(person, { ...CHANGE, turns: [...work, report] });
  expect(await saved(path)).toEqual({});
});

test("a coder on a model with a small window starts fresh when the saved conversation does not fit it", async () => {
  const { person, path } = await hub.seedProject("Small window");
  await install(person, [CODER], VERSION, SMALL);
  await completed(person, CHANGE);

  expect(await saved(path)).toEqual({});
});

test("a workflow carries on only its own runs, not those of another workflow that plays the same role", async () => {
  const { person, path } = await hub.seedProject("Shared role");
  await install(person, [BUILD_PLAN, DOCUMENT]);
  await completed(person, CHANGE, DOCUMENT);

  expect(await saved(path, BUILD_PLAN)).toEqual({});
  expect((await saved(path, DOCUMENT)).stepState).toBeDefined();
});

test("a coder starts fresh after one that did not complete", async () => {
  const { person, path } = await hub.seedProject("Stopped");
  await install(person, [CODER]);
  await completed(person, CHANGE);
  await stopped(person, CODER);

  expect(await saved(path)).toEqual({});
});

test("a coder starts fresh when the saved conversation has a result without its call", async () => {
  const { person, path } = await hub.seedProject("Corrupt");
  await install(person, [CODER]);
  await completed(person, { ...CHANGE, turns: CHANGE.turns.slice(2) });

  expect(await saved(path)).toEqual({});
});

test("only someone who manages the project reads a saved conversation, and only of an installed workflow", async () => {
  const { projectId, person, path } = await hub.seedProject("Guarded");
  await install(person, [CODER]);
  await completed(person, CHANGE);
  const reader = await hub.seedMember(person, projectId, ["read"]);

  await expect(saved(path, CODER, reader)).rejects.toThrow("HTTP 403");
  await expect(
    hub.call("GET", `${path}/saved-transcripts/no-such-workflow`),
  ).rejects.toThrow("HTTP 404");
});
