import { isDeepStrictEqual } from "node:util";
import { type } from "arktype";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { stepsForAction } from "@corbits-builder/plan";
import { PlanView, StoredPlan } from "@corbits-builder/schemas/plan";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { resolveFacts, unmet } from "@corbits-builder/plugin-host/facts";
import { requiresText } from "@corbits-builder/plugin-host/text";
import { actorOf, type AccessEnv } from "../access/index.ts";
import {
  actionUnmetText,
  taskNote,
  workflowAddedNote,
} from "../config/answers.ts";
import { body, security } from "../http/route-parts.ts";
import { actorKey, type Actor } from "../lib/actor.ts";
import type { Checks } from "../plugins/checks.ts";
import { CATALOG, catalogFor } from "../plugins/catalog.ts";
import {
  askedScreens,
  projectRead,
  runTask,
  shownScreens,
} from "../plugins/screens.ts";
import { RequestError } from "../http/errors.ts";
import type { ProjectState } from "../values/project-values.ts";
import type { ProjectRuns } from "../projects/project-runs.ts";
import { saveValues, type ValueStores } from "../values/save.ts";
import type { PlanService } from "./service.ts";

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
  app: Hono<AccessEnv>,
  service: Pick<
    PlanService,
    | "readPlan"
    | "authorizeAction"
    | "addPlanStep"
    | "declinePlanStep"
    | "askPlanStep"
    | "workStanding"
    | "pluginSettings"
  >,
  artifacts: ValueStores["artifacts"],
  runs: Pick<
    ProjectRuns,
    | "runs"
    | "askedScreens"
    | "coordinator"
    | "tell"
    | "managesProject"
    | "coordinatorTurn"
  >,
  merge: ValueStores["merge"],
  checks: Pick<Checks, "run">,
) {
  // Only a person answers screens; the coordinator, which opens them, cannot be reading the plan
  // while one waits on an answer. An answered screen is still drawn from what the hub prepares.
  const readPlan = async (
    current: Actor,
    projectId: string,
    catalog: Catalog,
  ) => {
    const asked =
      current.kind === "person"
        ? await runs.askedScreens(current, projectId)
        : [];
    const { plan, read } = await service.readPlan({
      actor: current,
      projectId,
      catalog,
      asking: asked.flatMap((question) =>
        question.status === "open" ? [question.asked] : [],
      ),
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
    plugin?: string,
  ) => {
    const needsSettings =
      plugin !== undefined
        ? catalog.pluginSettings.has(plugin)
        : catalog.pluginSettings.size > 0;
    const [manages, coordinator, listed, pluginSettings] = await Promise.all([
      runs.managesProject(current, projectId),
      runs.coordinatorTurn(current, projectId),
      runs.runs(current, projectId),
      needsSettings ? service.pluginSettings(current, projectId) : undefined,
    ]);
    return {
      project: projectRead(
        catalog,
        {
          state,
          ...read,
          asking: read.asking.map(({ plugin, action }) => ({ plugin, action })),
          now: Date.now(),
          manages,
          coordinator,
          runs: listed,
          pluginSettings,
        },
        plugin,
      ),
      pluginSettings,
    };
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
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const state = await artifacts.projectState(current, projectId);
      const catalog = catalogFor(state);
      const { plan, asked, read } = await readPlan(current, projectId, catalog);
      // A screen's state, or what a question's screen draws, may hold what no model may read, so
      // only a person's read works them out. Only a person answers the questions, too.
      if (
        current.kind !== "person" ||
        (catalog.shown.length === 0 && asked.length === 0)
      )
        return c.json({
          steps: read.steps,
          updatedAt: plan.updatedAt,
          screens: [],
          asked: [],
        });
      const { project, pluginSettings } = await readProject(
        current,
        projectId,
        catalog,
        state,
        read,
      );
      return c.json({
        steps: read.steps,
        updatedAt: plan.updatedAt,
        screens: shownScreens(catalog, project, pluginSettings),
        asked: askedScreens(catalog, project, asked, pluginSettings),
      });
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
      const current = actorOf(c);
      if (current.kind !== "person")
        throw new RequestError(403, "only_a_person_acts");
      const asked = ActionRun(await body(c));
      if (asked instanceof type.errors)
        throw new RequestError(400, "invalid_action_run", { issues: asked });
      const projectId = c.req.param("projectId");
      const plugin = c.req.param("plugin");
      const name = c.req.param("action");
      const input = asked.input ?? {};
      await service.authorizeAction(current, projectId);
      const state = await artifacts.projectState(current, projectId);
      const catalog = catalogFor(state);
      const named = (each: { plugin: string; action: string }) =>
        each.plugin === plugin && each.action === name;
      const action = catalog.tasks.find(named) ?? catalog.actions.find(named);
      // A screen opens only as the coordinator's question.
      if (!action || action.kind === "screen")
        throw new RequestError(404, "action_not_found", {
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
            { triggeredBy: actorKey(current), waited: false },
          ),
        );
      const standing = await service.workStanding(
        current,
        projectId,
        { plugin, action: name },
        catalog,
        { includeAsk: false },
      );
      if (!standing.admitted)
        throw new RequestError(409, "plugin_turned_off", {
          plugin,
          hint: standing.hint,
        });
      const checked = action.validate(input);
      if (!checked.ok)
        throw new RequestError(400, "action_input_refused", {
          text: checked.text,
        });
      const { read } = await readPlan(current, projectId, catalog);
      const { facts, steps } = read;
      const missing = unmet(
        (action.builder.requires ?? []).map((alternative) =>
          resolveFacts(alternative, checked.input),
        ),
        facts,
      );
      if (missing.length > 0)
        throw new RequestError(409, "action_requirement_unmet", {
          text: actionUnmetText(requiresText(missing, catalog.factText)),
        });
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
          },
        );
        return c.json(ran);
      }
      const { project } = await readProject(
        current,
        projectId,
        catalog,
        state,
        read,
        action.plugin,
      );
      await runTask({
        task: action,
        read: project,
        input: checked.input,
        coordinatorRunning: async () =>
          (await runs.coordinator(current, projectId)) !== undefined,
        tell: async (note) => {
          await runs.tell(
            current,
            projectId,
            taskNote(action.definition.says, action.name, note),
          );
        },
        save: (saved) =>
          saveValues(current, projectId, saved, CATALOG.values, {
            artifacts,
            runs,
            merge,
          }),
      });
      return c.json(ran);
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
            { declined },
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
            throw new RequestError(400, "invalid_ask_first", { issues: input });
          ask = input;
        }
        return c.json(
          await service.askPlanStep(
            current,
            c.req.param("projectId"),
            c.req.param("stepId"),
            { ask },
          ),
        );
      },
    );
}
