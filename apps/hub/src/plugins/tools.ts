import { defineTool, type AnnotatedToolFactory } from "@intx/agent/authoring";
import { CredentialResponse } from "@intx/types";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import { questionInputSchema } from "@intx/inference";
import { QUESTION_TOOL_NAME, type ToolCall } from "@intx/types/runtime-core";
import {
  CheckList,
  CheckRan,
  ProjectRuns,
  ProjectValues,
  type CheckRecord,
} from "@corbits-builder/schemas/artifact";
import type { Filed } from "@corbits-builder/plugin";
import { WorkflowHttpError } from "@corbits-builder/plugin/http-json";
import { describedSchema } from "@corbits-builder/schemas/described-schema";
import {
  checkedDiscover,
  discoverFor,
  execute,
  executePause,
  INPUT_SCHEMAS,
  managePlan,
  manageRuns,
  type DiscoverSnapshot,
  type Project,
} from "@corbits-builder/plugin-host/coordinator";
import { fields } from "@corbits-builder/plugin-host/search/fields";
import { triggers } from "@corbits-builder/plugin-host/search/triggers";
import { words } from "@corbits-builder/plugin-host/search/words";
import {
  DISCOVER_DYNAMIC_DESCRIPTION,
  EXECUTE_DESCRIPTION,
  PLAN_DESCRIPTION,
  pluginHint,
  RUNS_DESCRIPTION,
  startAfter,
} from "@corbits-builder/plugin-host/text";
import { DiscoverContext, PlanView } from "@corbits-builder/schemas/plan";
import type { PluginHint } from "../environment.ts";
import {
  checkDeployments,
  projectSession,
  refusalText,
  resolveProjectOptions,
  type DeployEnv,
  type ProjectListing,
  type ProjectOptions,
  type ProjectSession,
} from "../projects/project-session.ts";
import { projectScopeFailure } from "../workflows/project-scope.ts";
import { inputFileName } from "../workflows/input-file-tools.ts";
import { agentDecidesApprovals } from "../config/preferences.ts";
import {
  INPUTS_DIRECTORY,
  isInputKind,
  skillPacksIndex,
  startHere,
} from "../config/inputs.ts";
import {
  CATALOG,
  projectCatalog,
  ProjectFollowing,
  SCREENS,
  WITH_SCREENS,
} from "./catalog.ts";
import { personFacts, projectFacts } from "./facts.ts";

// The least score a plugin needs to be hinted. One trigger word is all triggers can score. For fields,
// a word found in the handle, when, examples and summary ("font") scores 10, while common words
// alone ("I want to confront this problem") reach 9.
const TRIGGERS_HINT_LEAST = 1;
const FIELDS_HINT_LEAST = 10;
const HINT_SEARCHES = {
  triggers: { search: triggers, least: TRIGGERS_HINT_LEAST },
  fields: { search: fields, least: FIELDS_HINT_LEAST },
};
const MAX_HINTED = 3;
// Five slices batched into one response share five times the single-endpoint byte cap.
const DISCOVER_BATCH_SLICES = 5;

// The person's message with a note naming the screens its words suggest, or unchanged when none
// does: of each plugin its words find, the screens whose when shares one of them.
export function withPluginHint(hint: PluginHint, message: string): string {
  if (hint === "off") return message;
  const { search: hintSearch, least } = HINT_SEARCHES[hint];
  const asked = words(message);
  const hinted = hintSearch(message, WITH_SCREENS)
    .filter(({ score }) => score >= least)
    .slice(0, MAX_HINTED)
    .flatMap(({ handle }) =>
      SCREENS.filter(
        ({ plugin, when }) =>
          plugin === handle && [...words(when)].some((word) => asked.has(word)),
      ),
    );
  return hinted.length === 0 ? message : message + pluginHint(hinted);
}

// Interchange parks any call named question until the person answers, whatever definition offered
// it, so Builder offers it in its own words. Its input schema is Interchange's own JSON Schema form,
// since the option rules have none and the call is checked against the full type when it arrives.
const questionDefinition = {
  name: QUESTION_TOOL_NAME,
  description:
    "Ask the person one or more questions and wait for their answers. Use it only when the work would be done differently depending on the answer, and never for a choice an action has a screen for: open that screen with execute instead. The result is { answers: [{ question, answer: [the chosen labels or what they typed, then anything they added in their own words] }] } in the order asked, or { reply } when the person wrote back instead of answering; a reply is their answer in their own words.",
  inputSchema: describedSchema(
    { toJsonSchema: () => questionInputSchema },
    {
      questions: {
        about: "The questions to ask, in the order the person reads them.",
        fields: {
          question: {
            about: "The full question, as you would ask it in conversation.",
          },
          header: {
            about:
              "Two or three words naming the topic, such as Pages or Sign-in, shown above the question.",
          },
          options: {
            about:
              "The answers to pick from, the one you recommend first. Leave it empty only for an answer that has to be free text, such as a name.",
            fields: {
              label: {
                about:
                  "The answer in a few words. End the recommended option's label with (Recommended).",
              },
              description: {
                about:
                  "One plain sentence on what picking it means for the work.",
              },
            },
          },
          multiple: {
            about:
              "Set it to true when several options can all be true at once, such as which features or pages to include. Leave it out when the options rule each other out.",
          },
          custom: {
            about:
              "On unless set: the person may type their own answer instead, so never add an Other option. Set it to false only when the answer must be one of the options.",
          },
        },
      },
    },
  ),
};

// The project as it stands when a run's assignment is written, from the documents filed in it.
function filed(
  session: ProjectSession,
  { byKind, artifacts }: Pick<ProjectListing, "byKind" | "artifacts">,
): Filed {
  return {
    versions: byKind,
    approved: (kind) =>
      artifacts.find(
        (artifact) => artifact.artifactId === byKind.get(kind)?.artifactId,
      )?.approvedVersion,
    document: ({ artifactId }) => {
      const document = artifacts.find(
        (artifact) => artifact.artifactId === artifactId,
      );
      if (!document) throw new Error(`${artifactId} is not filed`);
      return {
        kind: document.kind,
        title: document.title,
        path: INPUTS_DIRECTORY + "/" + inputFileName(document),
      };
    },
    design: session.readDesign,
    startHere: (kinds, design) => {
      const unknown = kinds.find((kind) => !isInputKind(kind));
      if (unknown !== undefined)
        throw new Error(`${unknown} is not a document Builder stages`);
      const staged = kinds
        .filter(isInputKind)
        .filter((kind) => byKind.has(kind));
      const version = design ? byKind.get("design")?.version : undefined;
      if (staged.length === 0 && version === undefined) return undefined;
      return startHere(session.inputs(staged, byKind), version);
    },
  };
}

// A check runs within its action's ms on the hub; the call waits a little longer for its answer.
const CHECK_CALL_GRACE_MS = 15_000;

function buildProjectState(
  artifacts: Parameters<typeof personFacts>[0],
  preferences: Record<string, string>,
  checks: readonly CheckRecord[],
): DiscoverSnapshot["state"] {
  return {
    facts: projectFacts({ artifacts, preferences, checks }),
    personFacts: personFacts(artifacts),
    asksApprovals: !agentDecidesApprovals(preferences),
    checks,
    preferences,
  };
}

// Fetches discover's project slices in one hub round-trip and builds the project snapshot.
async function loadDiscoverContext(
  session: ProjectSession,
  includeValues: boolean,
): Promise<DiscoverSnapshot> {
  let path = session.projectPath + "/discover-context";
  if (!includeValues) path += "?includeValues=false";
  const raw = DiscoverContext.assert(
    await session.hub(
      path,
      undefined,
      undefined,
      undefined,
      session.options.maxResultBytes * DISCOVER_BATCH_SLICES,
    ),
  );
  return {
    state: buildProjectState(
      raw.artifacts.artifacts,
      raw.artifacts.preferences,
      raw.checks,
    ),
    following: raw.following,
    plan: raw.plan,
    values: raw.values,
  };
}

// The project as the coordinator's tools act on it, through the hub.
function project(
  session: ProjectSession,
  cachedDiscover?: DiscoverSnapshot,
): Project {
  const path = session.projectPath + "/following";
  const result: Project = {
    appStarters: CATALOG.appStarters,
    heldBack: startAfter,
    state: async () => {
      const [listed, checksResponse] = await Promise.all([
        session.listed(),
        session.hub(session.projectPath + "/checks"),
      ]);
      const { checks } = CheckList.assert(checksResponse);
      return buildProjectState(listed.artifacts, listed.preferences, checks);
    },
    check: async (action, input) =>
      CheckRan.assert(
        await session.hub(
          session.projectPath + "/check-runs",
          { plugin: action.plugin, action: action.action, input },
          action.ms + CHECK_CALL_GRACE_MS,
        ),
      ),
    following: async () =>
      ProjectFollowing.assert(await session.hub(path)).following,
    setFollowing: (following) => session.hub(path, { following }),
    values: async (names) =>
      ProjectValues.assert(
        await session.hub(
          `${session.projectPath}/values?${new URLSearchParams({ keys: names.join(",") })}`,
        ),
      ).values,
    start: (action, input, values, step) =>
      action.starter.run(
        action.builder.start,
        input,
        project(
          session.forAction({
            plugin: action.plugin,
            action: action.action,
            values,
            step,
          }),
        ),
        skillPacksIndex(action.packs),
      ),
    runs: async () =>
      ProjectRuns.assert(await session.hub(session.projectPath + "/runs")).runs,
    stop: (runId) =>
      session.hub(
        `${session.projectPath}/runs/${encodeURIComponent(runId)}/stop`,
        {},
      ),
    plan: async () =>
      PlanView.assert(await session.hub(session.projectPath + "/plan")),
    savePlan: (steps) =>
      session.hub(session.projectPath + "/plan", { steps }, undefined, "PUT"),
    hasCredential: async (name) => {
      try {
        const found = CredentialResponse.assert(
          await session.hub(
            `/api/tenants/${encodeURIComponent(session.options.tenantId)}/credentials/resolve/${encodeURIComponent(name)}`,
          ),
        );
        // Resolution matches a row by name alone; deploy takes only an active one the tenant owns.
        return found.status === "active" && found.principalId === null;
      } catch (error) {
        if (error instanceof WorkflowHttpError && error.status === 404)
          return false;
        throw error;
      }
    },
    working: async () => (await session.listed()).inFlight,
    startAlone: ({ workflow, correlation, assignment, busy, keep }) =>
      session.startAlone(
        workflow,
        correlation,
        async (state) => {
          const now = filed(session, state);
          return { content: await assignment(now), kept: await keep?.(now) };
        },
        busy,
      ),
    deploy: async ({ workflow, correlation, assignment, keep }) => {
      const { role, spec } = session.installed(workflow);
      const state = await session.listed();
      const now = filed(session, state);
      const content = await assignment(now);
      return session.deploy(
        role,
        spec,
        state.preferences,
        correlation,
        content,
        { kept: await keep?.(now) },
      );
    },
    startConcepts: ({ workflow, correlation, concepts, assignment, busy }) =>
      session.startConcepts(
        workflow,
        correlation,
        concepts,
        (state, concept) => assignment(filed(session, state), concept),
        busy,
      ),
  };
  if (cachedDiscover) {
    result.discoverContext = async () => cachedDiscover;
  }
  return result;
}

// What the person answers before an execute call goes on, checked against the project as it is
// before the call runs, so a failed read is thrown.
async function executeCheck(
  env: DeployEnv,
  options: ProjectOptions | undefined,
  call: ToolCall,
) {
  if (call.name !== "execute") return undefined;
  const signal = new AbortController().signal;
  const coordinated = project(
    projectSession(
      env,
      options ?? (await resolveProjectOptions(env.capabilities, signal)),
      signal,
    ),
  );
  return executePause(
    await projectCatalog(coordinated.values),
    coordinated,
    call.arguments,
  );
}

/**
 * The coordinator's way to act: discover finds a plugin, execute starts a specialist's action,
 * runs a check or opens a screen, whose answer records what it approves, runs lists and
 * stops the runs it started, plan keeps the project's plan, and question asks the person in words.
 */
export function createExecuteTools(
  options?: ProjectOptions,
): AnnotatedToolFactory<DeployEnv> {
  if (options) checkDeployments(options.workflows);
  const definitions = [
    {
      name: "discover",
      description: DISCOVER_DYNAMIC_DESCRIPTION,
      inputSchema: INPUT_SCHEMAS.discover,
    },
    {
      name: "execute",
      description: EXECUTE_DESCRIPTION,
      inputSchema: INPUT_SCHEMAS.execute,
    },
    {
      name: "runs",
      description: RUNS_DESCRIPTION,
      inputSchema: INPUT_SCHEMAS.runs,
    },
    {
      name: "plan",
      description: PLAN_DESCRIPTION,
      inputSchema: INPUT_SCHEMAS.plan,
    },
    questionDefinition,
  ];
  return defineTool<DeployEnv>({
    id: "@corbits-builder/plugins/execute",
    credentials: [{ handle: HUB_CREDENTIAL_HANDLE }],
    requires: ["capabilities"],
    definitions: [
      { name: "discover" },
      { name: "execute" },
      { name: "runs" },
      { name: "plan" },
      { name: QUESTION_TOOL_NAME },
    ],
    factory: (env) => ({
      definitions,
      checkCall: (call) => executeCheck(env, options, call),
      run: async (call, signal) => {
        if (!options) {
          try {
            return createExecuteTools(
              await resolveProjectOptions(env.capabilities, signal),
            )(env).run(call, signal);
          } catch (error) {
            return projectScopeFailure(call.id, error);
          }
        }
        const session = projectSession(env, options, signal);
        try {
          signal.throwIfAborted();
          if (call.name === "discover") {
            const { input, error } = checkedDiscover(
              CATALOG.plugins,
              call.arguments,
            );
            if (!input)
              return { callId: call.id, content: error, isError: true };
            const snapshot = await loadDiscoverContext(
              session,
              input.plugin === undefined,
            );
            const catalog = CATALOG.select(snapshot.values);
            return {
              callId: call.id,
              content: await discoverFor(
                catalog,
                project(session, snapshot),
                input,
              ),
            };
          }
          // Every tool sees one plugin per handle: the one the person selected for the project.
          const catalog = await projectCatalog(project(session).values);
          if (call.name === "execute")
            return {
              callId: call.id,
              ...(await execute(catalog, project(session), call.arguments)),
            };
          if (call.name === "runs")
            return {
              callId: call.id,
              ...(await manageRuns(project(session), call.arguments)),
            };
          if (call.name === "plan")
            return {
              callId: call.id,
              ...(await managePlan(catalog, project(session), call.arguments)),
            };
          return {
            callId: call.id,
            content: "unknown_plugin_tool",
            isError: true,
          };
        } catch (error) {
          return {
            callId: call.id,
            content: refusalText(error),
            isError: true,
          };
        }
      },
    }),
  });
}
