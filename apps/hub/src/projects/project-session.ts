import type { BaseEnv } from "@intx/agent/authoring";
import { getLogger } from "@intx/log";
import { WorkflowDeploymentResponse } from "@intx/types";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { StepStateImport } from "@intx/types/step-state-snapshot";
import { deriveRunAddress } from "@intx/workflow-deploy";
import { setTimeout as sleep } from "node:timers/promises";
import { type } from "arktype";
import { NativeSpecialistDeployment } from "@corbits-builder/schemas/native-specialist";
import { SourceRef } from "@corbits-builder/schemas";
import type { WorkflowProjectScope } from "@corbits-builder/schemas/installed-workflows";
import { StartRefusal, type Kept, type Role } from "@corbits-builder/plugin";
import {
  ArtifactContent,
  DesignBundle,
  type DesignConcept,
} from "@corbits-builder/schemas/artifact";
import { Preferences } from "@corbits-builder/schemas/preferences";
import type { InputKind } from "../config/inputs.ts";
import {
  designConceptCeiling,
  preferenceBlock,
} from "../config/preferences.ts";
import { resolveWorkflowProjectScope } from "@corbits-builder/plugin/project-scope";
import { CATALOG, WORKFLOW_PACKAGES } from "../plugins/catalog.ts";
import {
  workflowHttpJson,
  WorkflowHttpError,
} from "@corbits-builder/plugin/http-json";
import { DESIGN_STYLES } from "../artifacts/design-tweaks.ts";
import { requestErrorMetadata } from "../request-error.ts";

export interface DeployEnv extends BaseEnv {
  capabilities: RuntimeCapabilities;
}

export type ProjectOptions = {
  tenantId: string;
  projectId: string;
  domain: string;
  workflows: WorkflowProjectScope["workflows"];
  maxResultBytes: number;
};

const ArtifactList = type({
  "+": "ignore",
  artifacts: type({
    "+": "ignore",
    kind: "string > 0",
    artifactId: "string > 0",
    title: "string > 0",
    version: "number.integer > 0",
    sha256: /^[a-f0-9]{64}$/,
    "approvedVersion?": "number.integer > 0",
  }).array(),
  inFlight: type({
    "+": "ignore",
    runId: "string > 0",
    role: "string > 0",
    status: "'deployed' | 'running'",
    state: "'working' | 'waiting' | 'approval'",
    "concept?": "string > 0",
  }).array(),
  appBuilt: "boolean",
  preferences: Preferences,
});
// The step state a new run carries on from, as its deployment imports it; none for a fresh start.
export const ResumeState = type({
  "+": "reject",
  "stepState?": StepStateImport,
});
type Ref = typeof SourceRef.infer;

// The deployments route answers only after it installs, probes and gates the source, each stage
// under its own native deadline: sidecar ensure and connection 120s each, the probe 60s. A shorter
// client deadline abandons a deploy the hub still completes.
const DEPLOY_TIMEOUT_MS = 300_000;
const log = getLogger(["corbits-builder", "hub", "project-session"]);
// How long a start waits for a replied run of the same work to end; see ended below.
const TEARDOWN_WAIT_MS = 30_000;
const TEARDOWN_POLL_MS = 1_000;

// A turn's tool calls run concurrently (INFERENCE.md "Parallel execution"), so two starts of the
// coder, or of one concept's designer, in the same turn would both find it missing from inFlight.
const starting = new Set<string>();
export async function startOnce<T>(
  key: string,
  busy: () => Error,
  start: () => Promise<T>,
): Promise<T> {
  if (starting.has(key)) throw busy();
  starting.add(key);
  try {
    return await start();
  } finally {
    starting.delete(key);
  }
}

export const refusalText = (error: unknown) => {
  if (error instanceof StartRefusal || error instanceof WorkflowHttpError)
    return error.message;
  if (error instanceof Error) return error.name + ": " + error.message;
  return String(error);
};

/** The project the coordinator's run belongs to, with the specialists it may start. */
export async function resolveProjectOptions(
  capabilities: RuntimeCapabilities,
  signal: AbortSignal,
): Promise<ProjectOptions> {
  const scope = await resolveWorkflowProjectScope(
    capabilities,
    "coordinator",
    signal,
  );
  return {
    tenantId: scope.tenantId,
    projectId: scope.projectId,
    domain: scope.domain,
    workflows: scope.workflows,
    maxResultBytes: 1024 * 1024,
  };
}

export function checkDeployments(workflows: ProjectOptions["workflows"]) {
  for (const deployment of Object.values(workflows)) {
    if (!deployment) continue;
    const checked = NativeSpecialistDeployment.assert(deployment);
    if (!checked.sourceOfferingIds.includes(checked.defaultSourceOfferingId))
      throw new Error("invalid_specialist_default_offering");
  }
}

// The plugin action a session starts runs for, the plan step they do when the coordinator could
// tell which, and the block of project values each run's assignment carries.
type Assigned = {
  plugin: string;
  action: string;
  values: string;
  step: string | undefined;
};

/**
 * The coordinator's view of its project through the hub, and the way it starts a specialist there.
 * With assigned, each run it starts is recorded as started for that plugin action before its
 * assignment, which carries the action's block of project values.
 */
export function projectSession(
  env: DeployEnv,
  options: ProjectOptions,
  signal: AbortSignal,
  assigned?: Assigned,
) {
  const projectPath =
    "/api/tenants/" +
    encodeURIComponent(options.tenantId) +
    "/projects/" +
    encodeURIComponent(options.projectId);
  const hub = (
    path: string,
    body?: unknown,
    timeoutMs?: number,
    method?: "PUT",
  ) => {
    const request: Parameters<typeof workflowHttpJson>[0] = {
      capabilities: env.capabilities,
      handle: HUB_CREDENTIAL_HANDLE,
      path,
      maxResponseBytes: options.maxResultBytes,
      signal,
    };
    if (body !== undefined) request.body = body;
    if (method !== undefined) request.method = method;
    if (timeoutMs !== undefined) request.timeoutMs = timeoutMs;
    return workflowHttpJson(request);
  };
  const listed = async () => {
    const list = ArtifactList.assert(await hub(projectPath + "/artifacts"));
    const byKind = new Map<string, Ref>();
    for (const { kind, artifactId, version, sha256 } of list.artifacts)
      if (kind !== "design_option")
        byKind.set(kind, { artifactId, version, sha256 });
    return {
      artifacts: list.artifacts,
      byKind,
      inFlight: list.inFlight,
      appBuilt: list.appBuilt,
      preferences: list.preferences,
    };
  };
  type Listed = Awaited<ReturnType<typeof listed>>;
  // A filed design runs to MAX_DESIGN_BYTES, past the cap on the hub's other replies.
  const readDesign = async (ref: Ref) => {
    const { title, content } = ArtifactContent.assert(
      await workflowHttpJson({
        capabilities: env.capabilities,
        handle: HUB_CREDENTIAL_HANDLE,
        path:
          projectPath +
          "/artifacts/" +
          encodeURIComponent(ref.artifactId) +
          "?version=" +
          String(ref.version),
        maxResponseBytes: Number.POSITIVE_INFINITY,
        signal,
      }),
    );
    const { files } = DesignBundle.assert(JSON.parse(content));
    const tokens = files["DESIGN.md"];
    if (tokens === undefined) throw new Error(`${title} has no DESIGN.md`);
    const design: { title: string; tokens: string; styles?: string } = {
      title,
      tokens,
    };
    const styles = files[DESIGN_STYLES];
    if (styles !== undefined) design.styles = styles;
    return design;
  };
  // A fresh deployment warms its workspace with the current versions, the ones named here.
  const inputs = (kinds: readonly InputKind[], byKind: Map<string, Ref>) =>
    kinds.map((kind) => {
      const ref = byKind.get(kind);
      if (!ref) throw new Error(`${kind} is not filed`);
      return { kind, version: ref.version };
    });
  // Mail to a fresh deployment lands in its durable inbox and fires the run, so the deploy
  // response is enough to send the assignment, which carries the person's preferences that
  // apply to the receiving role. Before it is sent, the run keeps what its action's start kept
  // and beforeAssign records anything else against it. With stepState the run starts from that
  // conversation, and the assignment is its next message.
  const deploy = async (
    role: Role,
    workflowSpec: NativeSpecialistDeployment | undefined,
    preferences: Preferences,
    correlationId: string,
    content: string,
    {
      kept,
      beforeAssign,
      stepState,
    }: {
      kept?: Kept | undefined;
      beforeAssign?: (runId: string) => Promise<unknown>;
      stepState?: StepStateImport | undefined;
    } = {},
  ) => {
    if (kept && !assigned)
      throw new Error("a run keeps a record or values only for its action");
    if (!workflowSpec)
      throw new StartRefusal(
        role.name + "_unavailable: no " + role.name + " workflow is installed",
      );
    const deployment = WorkflowDeploymentResponse.assert(
      await hub(
        "/api/tenants/" +
          encodeURIComponent(options.tenantId) +
          "/workflows/deployments",
        { ...workflowSpec, stepState },
        DEPLOY_TIMEOUT_MS,
      ),
    );
    if (assigned)
      await hub(projectPath + "/run-actions", {
        runId: deployment.id,
        plugin: assigned.plugin,
        action: assigned.action,
        step: assigned.step,
        record: kept?.record,
        values: kept?.values,
      });
    await beforeAssign?.(deployment.id);
    await env.capabilities.resolve("mail.transport").send(
      {
        to: [
          deriveRunAddress({ runId: deployment.id, domain: options.domain }),
        ],
        type: "conversation.message",
        correlationId: correlationId + "-" + deployment.id,
        content:
          content +
          (assigned?.values ?? "") +
          preferenceBlock(preferences, role),
      },
      signal,
    );
    return { runId: deployment.id, role: role.name, status: deployment.status };
  };
  // A run that replied is between turns while teardown versions its last files and gives up its
  // access, VERSION_CLOSE_MS in the sidecar's tools, before it ends. A start for the same
  // work waits that out, with room for the run to settle, rather than refuse a change the person
  // just approved. Any other live run is still at work.
  const ended = async (isRun: (run: Listed["inFlight"][number]) => boolean) => {
    const deadline = Date.now() + TEARDOWN_WAIT_MS;
    for (;;) {
      const state = await listed();
      const live = state.inFlight.find(isRun);
      if (
        !live ||
        live.status !== "running" ||
        live.state !== "waiting" ||
        Date.now() >= deadline
      )
        return { state, live };
      await sleep(TEARDOWN_POLL_MS, undefined, { signal });
    }
  };
  // The role and installed deployment of a workflow a project starts.
  const installed = (workflow: string) => {
    const name = WORKFLOW_PACKAGES.get(workflow);
    const role = name === undefined ? undefined : CATALOG.role(name);
    if (role === undefined)
      throw new Error(`${workflow} is not a workflow a project starts`);
    return { role, spec: options.workflows[workflow] };
  };
  // The one-at-a-time slot a role takes: its own, unless it declares it shares another's.
  const slotOf = (name: string) => CATALOG.role(name)?.slot ?? name;
  // The state a run of the installed workflow carries on from: the conversation of the workflow's
  // newest run in the project, shortened by the hub. It runs past the cap on other replies.
  // A failed read falls back to a fresh start so a transient hub error or missing offering does
  // not block the person's change.
  const resumeState = async (
    workflow: string,
    workflowSpec: NativeSpecialistDeployment,
  ) => {
    const query = new URLSearchParams({
      offering: workflowSpec.defaultSourceOfferingId,
    });
    try {
      const found = ResumeState.assert(
        await workflowHttpJson({
          capabilities: env.capabilities,
          handle: HUB_CREDENTIAL_HANDLE,
          path: `${projectPath}/resume-state/${encodeURIComponent(workflow)}?${query}`,
          maxResponseBytes: Number.POSITIVE_INFINITY,
          signal,
        }),
      );
      return found.stepState;
    } catch (error) {
      if (signal.aborted) throw error;
      log.warn("Saved conversation could not be read; starting fresh", {
        projectId: options.projectId,
        workflow,
        ...requestErrorMetadata(error),
      });
      return undefined;
    }
  };
  // One run in the workflow's role's slot at a time; a start waits for the last one to end. task builds
  // the assignment from the project as it then stands, and what to keep for the run before it is
  // assigned, or refuses; busy says why none started, with the live run when one is still
  // working and none while another is starting. With resume the run carries on the conversation of
  // the workflow's newest run, read once that run has ended.
  const startAlone = (
    workflow: string,
    correlationId: string,
    task: (
      state: Listed,
    ) => Promise<{ content: string; kept?: Kept | undefined }>,
    busy: (live?: Listed["inFlight"][number]) => Error,
    resume: boolean,
  ) => {
    const { role, spec } = installed(workflow);
    const slot = slotOf(role.name);
    return startOnce(options.projectId + ":" + slot, busy, async () => {
      const { state, live } = await ended((run) => slotOf(run.role) === slot);
      if (live) throw busy(live);
      const { content, kept } = await task(state);
      let stepState: StepStateImport | undefined;
      if (resume && spec) stepState = await resumeState(workflow, spec);
      return deploy(role, spec, state.preferences, correlationId, content, {
        kept,
        stepState,
      });
    });
  };
  // A run of the workflow for each concept, each concept one run's at a time and recorded as that
  // run's before its assignment. task builds a concept's assignment from the project as it then
  // stands, or refuses; busy says why a concept did not start, with the live run when one still
  // works on it and none while another is starting. Each concept reports its own outcome.
  const startConcepts = async (
    workflow: string,
    correlationId: string,
    concepts: readonly DesignConcept[],
    task: (state: Listed, concept: DesignConcept) => string,
    busy: (concept: string, live?: Listed["inFlight"][number]) => Error,
  ) => {
    const { role, spec } = installed(workflow);
    const { inFlight } = await listed();
    // The person decides how many concepts start; the preference guides the coordinator when they
    // named no number, so only the ceiling holds here.
    const limit = designConceptCeiling();
    // A requested concept already at work is refused below but still counts toward the limit.
    const labels = new Set(
      inFlight.flatMap((run) =>
        run.role === role.name && run.concept ? [run.concept] : [],
      ),
    );
    for (const concept of concepts) labels.add(concept.label);
    if (labels.size > limit)
      throw new StartRefusal(
        "too_many_concepts: at most " +
          String(limit) +
          " design concepts can be at work at a time, counting those already started",
      );
    const start = (concept: DesignConcept) =>
      startOnce(
        options.projectId + ":" + role.name + ":" + concept.label,
        () => busy(concept.label),
        async () => {
          // A run still "deployed" never received its assignment, so it does not hold the concept.
          const { state, live } = await ended(
            (run) =>
              run.role === role.name &&
              run.status === "running" &&
              run.concept === concept.label,
          );
          const content = task(state, concept);
          if (live) throw busy(concept.label, live);
          const started = await deploy(
            role,
            spec,
            state.preferences,
            correlationId,
            content,
            {
              beforeAssign: (runId) =>
                hub(projectPath + "/run-concepts", { runId, concept }),
            },
          );
          return { ...started, concept: concept.label };
        },
      );
    // One concept that fails to start leaves the others at work, so each reports its own outcome.
    return (await Promise.allSettled(concepts.map(start))).map(
      (outcome, index) =>
        outcome.status === "fulfilled"
          ? outcome.value
          : {
              concept: concepts[index]!.label,
              error: refusalText(outcome.reason),
            },
    );
  };
  return {
    options,
    projectPath,
    hub,
    listed,
    readDesign,
    inputs,
    deploy,
    installed,
    startAlone,
    startConcepts,
    // The same session, starting runs for a plugin action.
    forAction: (action: Assigned) =>
      projectSession(env, options, signal, action),
  };
}

export type ProjectSession = ReturnType<typeof projectSession>;
export type ProjectListing = Awaited<ReturnType<ProjectSession["listed"]>>;
