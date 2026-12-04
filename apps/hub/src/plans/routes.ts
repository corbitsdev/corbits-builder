import { isDeepStrictEqual } from "node:util";
import { type } from "arktype";
import type { Context, Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import type { TenantEnv } from "@intx/hub-api";
import { showsScreen } from "@corbits-builder/schemas/conversation";
import { stepsForAction } from "@corbits-builder/plan";
import {
  DiscoverContext,
  PlanView,
  PlanWrite,
  StoredPlan,
} from "@corbits-builder/schemas/plan";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { planRefusal } from "@corbits-builder/plugin-host/coordinator";
import { resolveFacts, unmet } from "@corbits-builder/plugin-host/facts";
import { requiresText } from "@corbits-builder/plugin-host/text";
import { actorOf } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import { mailRunAsCaller } from "../mail/caller-mail.ts";
import { askedQuestions } from "../plugins/question.ts";
import type { Checks } from "../plugins/checks.ts";
import {
  ResolvedPluginSettings,
  WorkAdmission,
  WorkStanding,
} from "@corbits-builder/schemas/plugin-settings";
import {
  actionUnmetText,
  taskNote,
  workflowAddedNote,
} from "../config/answers.ts";
import type { createArtifactService } from "../artifacts/service.ts";
import { body, security } from "../http/route-parts.ts";
import {
  CATALOG,
  catalogOf,
  projectCatalog,
  unfinishedPlans,
} from "../plugins/catalog.ts";
import type { Actor } from "../lib/actor.ts";
import {
  readProjectValues,
  type ProjectState,
} from "../values/project-values.ts";
import {
  askedScreens,
  projectRead,
  runTask,
  shownScreens,
} from "../plugins/screens.ts";
import type { createValueService } from "../values/service.ts";
import type { createPlanService } from "./service.ts";

const AskFirst = type({ "+": "reject", askFirst: "boolean" });
const ActionRun = type({ "+": "reject", "input?": "Record<string, unknown>" });

const DECLINE_ROUTES = [
  {
    declined: true,
    path: "decline",
    operationId: "declinePlanStep",
    description:
      "The signed-in person declines an optional plan step. The step stays in the plan as skipped, declined by the person, the coordinator cannot start that work while it is declined, and the coordinator gets a hub note saying so. A step its ready-made plan requires cannot be declined.",
  },
  {
    declined: false,
    path: "undecline",
    operationId: "undeclinePlanStep",
    description:
      "The signed-in person restores an optional plan step they declined, and the coordinator gets a hub note saying so.",
  },
];
const ASK_ROUTES = [
  {
    goAhead: true,
    path: "go",
    operationId: "goAheadPlanStep",
    description:
      "The signed-in person gives the go-ahead on a plan step they asked to be consulted on, and the coordinator gets a hub note saying so. A step not set to ask first cannot be given one.",
  },
  {
    goAhead: false,
    path: "ask-first",
    operationId: "askFirstPlanStep",
    description:
      'The signed-in person turns "ask me first" on or off for a plan step that has not started. Turning it on clears an earlier go-ahead. The coordinator gets a hub note saying so.',
  },
];

export function mountPlanRoutes(
  app: Hono<TenantEnv>,
  service: Pick<
    ReturnType<typeof createPlanService>,
    | "readPlan"
    | "authorizeAction"
    | "addPlanStep"
    | "coordinatorTeller"
    | "savePlan"
    | "declinePlanStep"
    | "askPlanStep"
    | "workStanding"
    | "pluginSettings"
  >,
  artifacts: Pick<
    ReturnType<typeof createArtifactService>,
    | "projectState"
    | "managesProject"
    | "coordinatorTurn"
    | "runs"
    | "projectFollowing"
    | "saveStyleTokens"
  >,
  values: Pick<ReturnType<typeof createValueService>, "saveStoredValues">,
  nativeFetch?: (request: Request) => Promise<Response>,
  checks?: Pick<Checks, "run">,
) {
  const projectView = async (current: Actor, projectId: string) => {
    const state = await artifacts.projectState(current, projectId);
    const catalog = await projectCatalog(async (names) =>
      readProjectValues(names, state, CATALOG.values),
    );
    return { state, catalog };
  };
  // Only a person reads the conversation; the coordinator, which asks the questions, cannot be
  // reading the plan while one waits on an answer.
  const personQuestions = async (c: Context<TenantEnv>, projectId: string) => {
    if (c.get("principal")?.kind !== "user") return [];
    const { questions } = await askedQuestions(c, nativeFetch, projectId);
    return questions;
  };
  const readPlan = async (
    c: Context<TenantEnv>,
    projectId: string,
    catalog: Catalog,
  ) => {
    const asked = await personQuestions(c, projectId);
    const asking = [];
    for (const question of asked)
      if (question.status === "open" && showsScreen(question))
        asking.push(question.asked);
    const { plan, read } = await service.readPlan({
      actor: actorOf(c),
      projectId,
      catalog,
      asking,
    });
    return { plan, asked, read };
  };
  // What a screen's state or a task reads of the project, as of now.
  const readProject = async (
    current: Actor,
    projectId: string,
    catalog: Catalog,
    state: ProjectState,
    read: Awaited<ReturnType<typeof readPlan>>["read"],
  ) => {
    const [manages, coordinator, runs] = await Promise.all([
      artifacts.managesProject(current, projectId),
      artifacts.coordinatorTurn(current, projectId),
      artifacts.runs(current, projectId),
    ]);
    return projectRead(catalog, {
      state,
      ...read,
      asking: read.asking.map(({ plugin, action }) => ({ plugin, action })),
      now: Date.now(),
      manages,
      coordinator,
      runs,
    });
  };
  app.get(
    "/:projectId/plan",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "readProjectPlan",
      description:
        "The project's saved plan: the plugin actions to run, in order, each with its children; no steps when none was saved. Each step says where it stands, worked out from the project's facts, its checks' latest records, the coordinator's runs and the questions the person has not answered: done, failed, running, needs_you, waiting (with what it needs), not_started, skipped or cancelled. A person's read also lists the screens plugins show on their own, each with its state, where it stands and when the clock alone next changes it. It also gives what the hub prepared for the screens of the coordinator's questions.",
      security,
      responses: {
        200: {
          description: "The saved plan, each step with where it stands",
          content: { "application/json": { schema: resolver(PlanView) } },
        },
        503: { description: "The hub cannot read the project's records" },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const { state, catalog } = await projectView(current, projectId);
      const { plan, asked, read } = await readPlan(c, projectId, catalog);
      // A screen's state, or what a question's screen draws, may hold what no model may read, so
      // only a person's read works them out. Only a person reads the questions, too.
      const person = c.get("principal")?.kind === "user";
      if (!person || (catalog.shown.length === 0 && asked.length === 0))
        return c.json({
          steps: read.steps,
          updatedAt: plan.updatedAt,
          screens: [],
          asked: [],
        });
      const project = await readProject(
        current,
        projectId,
        catalog,
        state,
        read,
      );
      return c.json({
        steps: read.steps,
        updatedAt: plan.updatedAt,
        screens: shownScreens(catalog, project),
        asked: askedScreens(catalog, project, asked),
      });
    },
  );
  app.get(
    "/:projectId/discover-context",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "readDiscoverContext",
      description:
        "What the coordinator's discover reads of the project, in one call: the facts that hold, the go-ahead facts the person's own answers made true, whether the person decides approvals, the latest record of each check, the ready-made plans the project is following and has not finished, its plan with where each step stands as a run reads it, and the value of each project value its plugins declare, null where it has none. A private value is null to a caller who may not manage the project.",
      security,
      responses: {
        200: {
          description: "What discover reads of the project",
          content: {
            "application/json": { schema: resolver(DiscoverContext) },
          },
        },
        503: { description: "The hub cannot read the project's records" },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const { state, catalog } = await projectView(current, projectId);
      // Only a person reads the conversation, so the coordinator's read has no questions in it.
      const { recorded, read } = await service.readPlan({
        actor: current,
        projectId,
        catalog,
        asking: [],
      });
      const [following, manages, plugins] = await Promise.all([
        artifacts.projectFollowing(current, projectId),
        artifacts.managesProject(current, projectId),
        service.pluginSettings(current, projectId),
      ]);
      return c.json({
        facts: [...recorded.facts],
        personFacts: [...recorded.personFacts],
        asksApprovals: recorded.asksApprovals,
        checks: recorded.checks,
        following: unfinishedPlans(following, recorded.facts),
        steps: read.steps,
        values: readProjectValues(
          [...catalog.values.keys()],
          state,
          CATALOG.values,
          manages,
        ),
        plugins,
      });
    },
  );
  app.get(
    "/:projectId/plugin-settings",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "readProjectPluginSettings",
      description:
        "Each plugin's on or off and settings for the project's work, from its workspace's Settings.",
      security,
      responses: {
        200: {
          description: "Each plugin's resolved settings",
          content: {
            "application/json": { schema: resolver(ResolvedPluginSettings) },
          },
        },
      },
    }),
    async (c) =>
      c.json(
        await service.pluginSettings(actorOf(c), c.req.param("projectId")),
      ),
  );
  app.post(
    "/:projectId/work-admission",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "admitPluginWork",
      description:
        "The coordinator asks, before it starts or opens a plugin's action, whether that work may start. Work of a plugin turned off in Settings does not start; when it is an open plan step, the answer names the step the person is asked to skip or to replace with what they type.",
      security: [{ coordinatorBearer: [] }],
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(WorkAdmission) } },
      },
      responses: {
        200: {
          description: "Whether the work may start",
          content: { "application/json": { schema: resolver(WorkStanding) } },
        },
      },
    }),
    async (c) => {
      const work = WorkAdmission(await body(c));
      if (work instanceof type.errors)
        throw new ProjectError(400, "invalid_work_admission", { issues: work });
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const { catalog } = await projectView(current, projectId);
      return c.json(
        await service.workStanding(current, projectId, work, catalog),
      );
    },
  );
  app.post(
    "/:projectId/plugins/:plugin/actions/:action",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "runPluginAction",
      description:
        "The signed-in person runs one of a plugin's actions from its screen, refused while what it requires does not hold. A check runs; a workflow joins the plan with the person's go-ahead; a task runs in the hub and saves the values it writes. The coordinator gets one hub note of it.",
      security: [{ sessionCookie: [] }, { deviceBearer: [] }],
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(ActionRun) } },
      },
      responses: {
        200: { description: "The action ran" },
        400: { description: "An input the action does not take" },
        403: { description: "The caller is not a person on the project" },
        404: { description: "No task, check or workflow by that name" },
        409: {
          description:
            "What the action requires does not hold, or a task would tell a coordinator that is not running; text says why",
        },
      },
    }),
    async (c) => {
      if (c.get("principal")?.kind !== "user")
        throw new ProjectError(403, "only_a_person_acts");
      if (!checks) throw new ProjectError(503, "plan_state_unavailable");
      const asked = ActionRun(await body(c));
      if (asked instanceof type.errors)
        throw new ProjectError(400, "invalid_action_run", { issues: asked });
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const plugin = c.req.param("plugin");
      const name = c.req.param("action");
      const input = asked.input ?? {};
      await service.authorizeAction(current, projectId);
      const { state, catalog } = await projectView(current, projectId);
      const named = (each: { plugin: string; action: string }) =>
        each.plugin === plugin && each.action === name;
      const action = catalog.tasks.find(named) ?? catalog.actions.find(named);
      // A screen opens only as the coordinator's question.
      if (!action || action.kind === "screen")
        throw new ProjectError(404, "action_not_found", {
          plugin,
          action: name,
        });
      // A check is run as the checks route runs it, which checks its input and requires.
      if (action.kind === "check")
        return c.json(
          await checks.run(
            current,
            projectId,
            { plugin, action: name, input },
            {
              triggeredBy: `person:${current.principalId}`,
              waited: false,
              origin: new URL(c.req.url).origin,
            },
          ),
        );
      const standing = await service.workStanding(
        current,
        projectId,
        { plugin, action: name },
        catalog,
      );
      if (!standing.admitted)
        throw new ProjectError(409, "plugin_turned_off", {
          plugin,
          hint: standing.hint,
        });
      const checked = action.validate(input);
      if (!checked.ok)
        throw new ProjectError(400, "action_input_refused", {
          text: checked.text,
        });
      const { read } = await readPlan(c, projectId, catalog);
      const { facts, steps } = read;
      const missing = unmet(
        (action.builder.requires ?? []).map((alternative) =>
          resolveFacts(alternative, checked.input),
        ),
        facts,
      );
      if (missing.length > 0)
        throw new ProjectError(409, "action_requirement_unmet", {
          text: actionUnmetText(requiresText(missing, catalog.factText)),
        });
      const mailRun = (runId: string, content: string) =>
        mailRunAsCaller(c, nativeFetch, current.tenantId, runId, content);
      const ran = { plugin, action: name };
      if (action.kind === "workflow") {
        // Planned work runs again under its own step ids, so a click never adds it twice; a step
        // already running is left as it is.
        const planned = stepsForAction(steps, { plugin, action: name }).filter(
          (step) => isDeepStrictEqual(step.input, input),
        );
        let goAhead: string[] | undefined;
        if (planned.length > 0)
          goAhead = planned
            .filter(({ state }) => state !== "running")
            .map(({ id }) => id);
        await service.addPlanStep(
          current,
          projectId,
          {
            title: action.description,
            plugin,
            action: name,
            input,
            askFirst: false,
          },
          {
            goAhead,
            note: workflowAddedNote(action.description, action.name),
            mailRun,
          },
        );
        return c.json(ran);
      }
      await runTask(
        c,
        projectId,
        catalog,
        {
          task: action,
          read: await readProject(current, projectId, catalog, state, read),
          input: checked.input,
          teller: async () => {
            const tell = await service.coordinatorTeller(projectId, mailRun);
            if (tell === undefined) return undefined;
            return (note: string) =>
              tell(taskNote(action.definition.says, action.name, note));
          },
        },
        { artifacts, values },
        nativeFetch,
      );
      return c.json(ran);
    },
  );
  app.put(
    "/:projectId/plan",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "saveProjectPlan",
      description:
        "Replaces the project's plan. Every step's plugin and action must be installed and its input must fit that action; what the action requires need not hold yet. A step saved without an id gets one. Only a person gives a step its go-ahead or cancels it: a run's save keeps those already stored under each step's id and ignores any it sends.",
      security,
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(PlanWrite) } },
      },
      responses: {
        200: {
          description: "The plan as now stored",
          content: { "application/json": { schema: resolver(StoredPlan) } },
        },
        400: {
          description:
            "A step the catalog refuses; text names the step and says what is wrong and what to do",
        },
        409: {
          description:
            "A run's save leaves out or changes a step only the person may take out of the plan; text names the step and says what to do instead",
        },
      },
    }),
    async (c) => {
      const input = PlanWrite(await body(c));
      if (input instanceof type.errors)
        throw new ProjectError(400, "invalid_plan", { issues: input });
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const catalog = await catalogOf(
        artifacts.projectState,
        current,
        projectId,
      );
      const refused = planRefusal(catalog, input.steps);
      if (refused) throw new ProjectError(400, "plan_step_refused", refused);
      return c.json(
        await service.savePlan(current, projectId, input.steps, catalog),
      );
    },
  );
  for (const { declined, path, operationId, description } of DECLINE_ROUTES)
    app.post(
      `/:projectId/plan/steps/:stepId/${path}`,
      describeRoute({
        tags: ["Artifacts"],
        operationId,
        description,
        security: [{ sessionCookie: [] }, { deviceBearer: [] }],
        responses: {
          200: {
            description: "The plan as now stored",
            content: { "application/json": { schema: resolver(StoredPlan) } },
          },
          403: { description: "The caller is not a person on the project" },
          404: { description: "No plan step by that id" },
          409: {
            description:
              "The step is required by its plan; text says so for the person",
          },
        },
      }),
      async (c) => {
        const current = actorOf(c);
        return c.json(
          await service.declinePlanStep(
            current,
            c.req.param("projectId"),
            c.req.param("stepId"),
            {
              declined,
              mailRun: (runId, content) =>
                mailRunAsCaller(
                  c,
                  nativeFetch,
                  current.tenantId,
                  runId,
                  content,
                ),
            },
          ),
        );
      },
    );
  for (const { goAhead, path, operationId, description } of ASK_ROUTES)
    app.post(
      `/:projectId/plan/steps/:stepId/${path}`,
      describeRoute({
        tags: ["Artifacts"],
        operationId,
        description,
        security: [{ sessionCookie: [] }, { deviceBearer: [] }],
        responses: {
          200: {
            description: "The plan as now stored",
            content: { "application/json": { schema: resolver(StoredPlan) } },
          },
          400: { description: "The body is not { askFirst: boolean }" },
          403: { description: "The caller is not a person on the project" },
          404: { description: "No plan step by that id" },
          409: {
            description:
              "The step is not set to ask first; text says so for the person",
          },
        },
      }),
      async (c) => {
        const current = actorOf(c);
        let ask: { goAhead: true } | { askFirst: boolean } = { goAhead: true };
        if (!goAhead) {
          const input = AskFirst(await body(c));
          if (input instanceof type.errors)
            throw new ProjectError(400, "invalid_ask_first", { issues: input });
          ask = input;
        }
        return c.json(
          await service.askPlanStep(
            current,
            c.req.param("projectId"),
            c.req.param("stepId"),
            {
              ask,
              mailRun: (runId, content) =>
                mailRunAsCaller(
                  c,
                  nativeFetch,
                  current.tenantId,
                  runId,
                  content,
                ),
            },
          ),
        );
      },
    );
}
