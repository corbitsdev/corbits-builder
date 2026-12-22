import { searchTools } from "@corbits-builder/ai";
import { savedIn, type Started } from "@corbits-builder/plugin";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import { type } from "arktype";
import { isDirectorPlugin, type Catalog } from "../plugins/catalog.ts";
import {
  checkedDiscover,
  discoverFor,
  foundBy,
  INPUT_SCHEMAS,
  type Discover,
  type Project as CoordinatedProject,
} from "../plugins/discover.ts";
import { execute, executePause, startAfter } from "../plugins/execute.ts";
import { resolveFacts, skippedPlanFacts } from "../plugins/facts.ts";
import { isTurnedOff } from "../plugins/settings.ts";
import { lookCommand } from "@corbits-builder/isolation/look";
import type { HostTool, ToolResult } from "@corbits-builder/isolation/tools";
import {
  agentsCommand,
  DEFAULT_MINUTES,
  isSearchFallbackEnabled,
  spawn,
  type ActionContext,
} from "../projects/agents.ts";
import {
  ENDED,
  FEEDBACK_APPROVE_LABEL,
  feedbackCommand,
  handleSetPlanAnswer,
  PLAN_CHANGE_APPROVE_LABEL,
  PLAN_CHANGE_KEEP_LABEL,
  questionCommand,
  rulesCommand,
  savePlan,
  secretsCommand,
  setPlanCommand,
  usageCommand,
} from "./command-handlers.ts";
import { startTogether } from "../projects/design-batch.ts";
import { formFactorsOf, isDesign } from "../projects/project-types.ts";
import { saveCommand } from "../projects/session-files.ts";
import {
  AGENTS_FOLDER,
  need,
  refused,
  type SessionContext,
} from "../projects/shared.ts";
import {
  skillsCommand,
  skillsForPlugin,
  skillsFound,
  skillsText,
} from "./skills.ts";

const PropertiesSchema = type
  .Record("string", "unknown")
  .narrow((value) => !Array.isArray(value));

// The coordinator's commands, each a tool on its sandbox's builder command, and the project as the
// plugin host's discover and execute act on it. A description's first line goes in the system prompt
// on every turn; the lines after it show only in builder <name> --help.

const DISCOVER =
  "Finds plugin actions, ready-made plans, and skills: --query with the person's words, or --plugin for one plugin. Add --action to read an action's input before you first execute it.";
const EXECUTE =
  "Runs a plugin action: a work action starts an agent; a screen action opens a card, and the answer comes as your next message.\n" +
  "A work action returns the agent's id. --step ties the action to a plan step, so the step's state follows it. --minutes sets the agent's time.";
const SET_PLAN =
  "Adopts a ready-made plan with --plan <handle>, or overwrites the whole plan with --steps.\n" +
  "The plan is the steps the person sees as next. Each step's state follows its outcome: what its action returns, or a file of its kind you save. Keep a step's id to preserve its metadata and state. Done and running steps cannot be dropped. Optional steps skip at once unless their screen has a Skip control; open that screen instead. Skipping a required step, dropping, or replacing unfinished steps on an active plan opens a confirmation card.";
const SET_PLAN_INPUT_SCHEMA = {
  type: "object",
  properties: {
    plan: {
      type: "string",
      description:
        "Ready-made plan handle to adopt (for example build-web-app).",
    },
    steps: {
      type: "array",
      description:
        "Full ordered list of plan steps. Keep existing step ids to preserve metadata and state.",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "Existing step id to preserve." },
          title: {
            type: "string",
            description: "Short step title shown to the person.",
          },
          plugin: {
            type: "string",
            description: "Plugin handle for an action step.",
          },
          action: {
            type: "string",
            description: "Action name for an action step.",
          },
          input: { type: "object", description: "Optional action input." },
          kind: {
            type: "string",
            description:
              "Artifact kind for a step you write and save yourself.",
          },
          skipped: {
            type: "object",
            properties: {
              why: {
                type: "string",
                description: "Why this step is skipped; the person reads it.",
              },
            },
            required: ["why"],
          },
        },
        required: ["title"],
      },
    },
  },
};
const AGENTS =
  "Lists, starts, continues, and stops agents. Start one only for big or parallel work no plugin action fits.\n" +
  "A plugin action brings its own prompt and skills through execute; start brings an agent on your own assignment with the skills you name. Do lookups and small tweaks yourself. " +
  `Each agent works in its own folder, which you read at ${AGENTS_FOLDER}/<id>/, and reports back by itself when it is done or paused, so carry on with other work meanwhile.\n` +
  "  list                   each agent's status: running, paused, done, failed or stopped\n" +
  '  start "<assignment>"   an agent on your own assignment; --skills a,b, --kind of the file it makes, --title\n' +
  "  continue <id>          more minutes for a paused agent; --note says what to do next\n" +
  "  stop <id>";
const FILES =
  "Saves a file or folder from your workspace for the person to see.\n" +
  "It prints the id and version. Edit small things yourself and save them here.\n" +
  "  save <path> [--id <id>] [--kind <kind>] [--title <title>] [--values <json file>]\n" +
  "  save --values <json file>   the project values in that JSON file alone, with no file for the person\n" +
  "--kind is what the plan's steps read, such as product_requirements; saving the same kind again makes its next version, and so does --id. Saving the app folder saves the app; saving a designer's out folder saves its design. --values saves the project values in that JSON file. .inputs holds the latest of every saved file, and .inputs/files.md lists them; for a small edit, copy the file from .inputs, change it and save it.";
const RULES =
  "Keeps preferences the person states for the whole project, which you and every agent follow.\n" +
  "A request about the work in hand is done, not saved. Remove a rule when they take it back.\n" +
  '  add --rule "<rule>" --why "<reason>"\n' +
  "  list\n" +
  "  remove --id <id>";
const FEEDBACK =
  "Drafts a bug report or feedback about Builder on a card the person approves.\n" +
  "Nothing is recorded or submitted without the person's go-ahead.\n" +
  '  --title "<short summary>" --body "<details>" [--kind bug|feedback]';
const USAGE =
  "Shows your model and the tokens and time this project has used.\nUsage covers yours and each agent's. When estimating time and cost, always report both agent time and token counts from builder usage; on subscription sign-ins like ChatGPT, state that the plan covers tokens and give the token count.";
const QUESTION =
  "Asks the person questions on one card; their answer comes as your next message.\nUse it as new work starts, for the choices only they can settle that change what gets made, such as who it is for and what it must do. When an action has a card for the choice, open it with execute.\n  --questions '[{question, header (2 or 3 words), options: [{label, description}], multiple?}]'\nPut your recommendation first, its label ending (Recommended).";
const QUESTION_INPUT_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      description: "The questions to ask the person on one card.",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          header: { type: "string" },
          options: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                description: { type: "string" },
              },
              required: ["label", "description"],
            },
          },
          multiple: { type: "boolean" },
          custom: { type: "boolean" },
        },
        required: ["question"],
      },
    },
  },
  required: ["questions"],
};
const SECRETS =
  "Lists secrets, asks the person to approve one, or sends an HTTP request with an approved one.\n" +
  "The host proxy injects the approved secret. Secret values are never revealed.\n" +
  "  list\n" +
  '  request --name "<name>" --reason "<reason>"\n' +
  "  proxy <name> <url> [--method POST] [--header \"Key: Value\"] [--body '...']";

/** The one unfinished plan step for this action, when execute was not told which. */
function stepFor(session: SessionContext, input: Record<string, unknown>) {
  if (
    typeof input["step"] === "string" ||
    typeof input["plugin"] !== "string" ||
    typeof input["action"] !== "string"
  )
    return undefined;
  const open = session
    .planSteps()
    .flatMap((step) => ("steps" in step ? step.steps : [step]))
    .filter(
      (step) =>
        !step.finished &&
        step.plugin === input["plugin"] &&
        step.action === input["action"],
    );
  return open.length === 1 ? open[0]?.id : undefined;
}

/**
 * The project as Builder's plugin host acts on it, for an action started for this context. minutes
 * is the coordinator's time for what this execute starts, over the action's own.
 */
export function adapter(
  session: SessionContext,
  context?: ActionContext,
  minutes?: number,
  expectedEpoch?: number,
): CoordinatedProject {
  const data = session.project.data;
  const assertActive = () => {
    if (
      expectedEpoch !== undefined &&
      (session.isClosed ||
        session.isStopping ||
        session.stopEpoch !== expectedEpoch)
    ) {
      throw new Error(session.isClosed ? "session_closed" : "session_stopping");
    }
  };
  return {
    appStarters: session.catalog.appStarters,
    heldBack: startAfter,
    state: async () => ({
      ...session.facts(),
      skippedFacts: skippedPlanFacts(session.catalog, session.planSteps()),
      artifacts: session
        .listed()
        .map((item) =>
          isDesign(item) ? { ...item, formFactors: formFactorsOf(item) } : item,
        ),
    }),
    values: async (names) => session.values(names),
    working: async () => session.working(),
    following: async () => data.following,
    start: (action, input, values, step) => {
      assertActive();
      return action.starter.run(
        action.builder.start,
        input,
        adapter(
          session,
          {
            plugin: action.plugin,
            action: action.action,
            values,
            step,
            minutes: minutes ?? action.builder.minutes,
            kind: resolveFacts(action.builder.returns, input)
              .find((fact) => fact.startsWith("filed:"))
              ?.slice("filed:".length),
          },
          undefined,
          expectedEpoch,
        ),
        "",
      );
    },
    plan: async () => ({
      steps: session.planSteps({ ...session.cards(), open: [] }),
    }),
    hasCredential: session.options.access.hasCredential,
    workStanding: session.options.access.workStanding,
    deploy: async (run) =>
      spawn(session, {
        workflow: run.workflow,
        context: need(context),
        assignment: (filed) => run.assignment(filed),
        keep: run.keep,
        ...(expectedEpoch !== undefined ? { expectedEpoch } : {}),
      }),
    startConcepts: async (run) =>
      Promise.all(
        run.concepts.map(async (concept) => {
          try {
            const { runId } = await spawn(session, {
              workflow: run.workflow,
              context: need(context),
              concept,
              assignment: (filed) => run.assignment(filed, concept),
              ...(expectedEpoch !== undefined ? { expectedEpoch } : {}),
            });
            return { concept: concept.label, runId };
          } catch (cause) {
            if (
              cause instanceof Error &&
              (cause.message === "session_stopping" ||
                cause.message === "session_closed")
            ) {
              throw cause;
            }
            return {
              concept: concept.label,
              error: cause instanceof Error ? cause.message : String(cause),
            };
          }
        }),
      ),
    startTogether: ({ workflow, concepts, assignment, again, next }) => {
      const epoch = expectedEpoch ?? session.stopEpoch;
      return startTogether(session, {
        concepts,
        again,
        next,
        epoch,
        start: (concept, batch) =>
          spawn(session, {
            workflow,
            context: need(context),
            concept,
            batch,
            assignment: (filed) => assignment(filed, concept),
            expectedEpoch: epoch,
          }),
      });
    },
  };
}

function discoveryTools(session: SessionContext): HostTool[] {
  return [
    {
      name: "discover",
      description: DISCOVER,
      inputSchema: INPUT_SCHEMAS.discover,
      run: async (input) => {
        const checked = checkedDiscover(input);
        if (!checked.input) return refused(checked.error);
        const plugins = session.options.access.pluginSettings();
        const context = {
          ...session.facts(),
          facts: [...session.facts().facts],
          personFacts: [...session.facts().personFacts],
          following: session.project.data.following,
          steps: session.planSteps({ ...session.cards(), open: [] }),
          values: session.values([...session.catalog.values.keys()]),
          plugins,
        };
        const { query, plugin, action } = checked.input;
        const isSaved = savedIn(context.values);
        const pluginSkills =
          plugin !== undefined && action === undefined
            ? skillsForPlugin(plugin, isSaved)
            : [];
        const querySkills =
          query !== undefined ? skillsFound(query, isSaved) : [];
        const skills =
          pluginSkills.length === 0
            ? querySkills
            : [
                ...pluginSkills,
                ...querySkills.filter(
                  (skill) =>
                    !pluginSkills.some((own) => own.name === skill.name),
                ),
              ];
        return {
          content: [
            discoverFor(session.catalog, context, checked.input),
            skillsText(skills),
          ]
            .filter(Boolean)
            .join("\n\n"),
          data: {
            ...discoverData(session.catalog, checked.input, plugins),
            skills,
          },
        };
      },
    },
    skillsCommand(session.coordinatorWorkspace),
    {
      name: "execute",
      description: EXECUTE,
      inputSchema: {
        ...INPUT_SCHEMAS.execute,
        properties: {
          ...(PropertiesSchema.allows(INPUT_SCHEMAS.execute.properties)
            ? INPUT_SCHEMAS.execute.properties
            : {}),
          minutes: {
            type: "number",
            description:
              "Minutes for the agent it starts. Default: the action's.",
          },
        },
      },
      run: (input) => executeCommand(session, input),
    },
  ];
}

function projectTools(session: SessionContext): HostTool[] {
  return [
    {
      name: "set_plan",
      description: SET_PLAN,
      inputSchema: SET_PLAN_INPUT_SCHEMA,
      run: (input) => setPlanCommand(session, input),
    },
    {
      name: "agents",
      description: AGENTS,
      inputSchema: {
        type: "object",
        properties: {
          operation: { enum: ["list", "start", "continue", "stop"] },
          id: {
            type: "string",
            description: "The agent's id; for start, its assignment.",
          },
          skills: {
            description:
              "For start: the skills to copy into its .skills, as a,b or a JSON list.",
          },
          kind: {
            type: "string",
            description:
              "For start: the kind of the file it makes, as builder files save takes it.",
          },
          title: {
            type: "string",
            description:
              "For start: the name the person sees for what it makes.",
          },
          minutes: {
            type: "number",
            description: `For start and continue. Default ${String(DEFAULT_MINUTES)}.`,
          },
          note: {
            type: "string",
            description: "For continue: what to do next.",
          },
        },
        required: ["operation"],
      },
      run: (input) => agentsCommand(session, input),
    },
    {
      name: "files",
      description: FILES,
      inputSchema: {
        type: "object",
        properties: {
          operation: { enum: ["save"] },
          path: {
            type: "string",
            description: "A file or folder in your workspace.",
          },
          id: {
            type: "string",
            description:
              "The id of the saved file this is the next version of.",
          },
          kind: {
            type: "string",
            description:
              "What the plan's outcomes read it as, such as product_requirements.",
          },
          title: {
            type: "string",
            description:
              "The name the person sees; use the one you use with them.",
          },
          values: {
            type: "string",
            description: "A JSON file of project values to save with it.",
          },
        },
        required: ["operation"],
      },
      run: (input, call) => saveCommand(session, input, call.cwd),
    },
  ];
}

function conversationTools(session: SessionContext): HostTool[] {
  return [
    {
      name: "rules",
      description: RULES,
      inputSchema: {
        type: "object",
        properties: {
          operation: { enum: ["add", "list", "remove"] },
          rule: {
            type: "string",
            description: "For add: the rule, as the person put it.",
          },
          why: { type: "string", description: "For add: why they want it." },
          id: {
            type: "string",
            description: "For remove: the rule's id, as list shows it.",
          },
        },
        required: ["operation"],
      },
      run: (input) => rulesCommand(session, input),
    },
    {
      name: "usage",
      description: USAGE,
      inputSchema: { type: "object", properties: {} },
      run: (input) => usageCommand(session, input),
    },
    {
      name: "feedback",
      description: FEEDBACK,
      inputSchema: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "Short summary of the bug or feedback.",
          },
          body: {
            type: "string",
            description: "Details, reproduction steps, or context.",
          },
          kind: {
            enum: ["bug", "feedback"],
            description: "Report kind. Default feedback.",
          },
        },
        required: ["title", "body"],
      },
      run: (input) => feedbackCommand(session, input),
    },
    {
      name: "question",
      description: QUESTION,
      inputSchema: QUESTION_INPUT_SCHEMA,
      run: (input) => questionCommand(session, input),
    },
    {
      name: "secrets",
      description: SECRETS,
      inputSchema: {
        type: "object",
        properties: {
          operation: { enum: ["list", "request", "proxy"] },
          name: {
            type: "string",
            description:
              "For request/proxy: the secret name from builder secrets list.",
          },
          url: {
            type: "string",
            description:
              "For proxy: target HTTPS URL matching the secret's allowedHost.",
          },
          method: {
            type: "string",
            description: "For proxy: HTTP method (default GET).",
          },
          header: {
            description:
              'For proxy: optional HTTP header as "Key: Value" or a JSON array of them.',
          },
          headers: {
            type: "object",
            description: "For proxy: optional HTTP headers object.",
          },
          body: {
            description: "For proxy: optional request body (string or JSON).",
          },
          reason: {
            type: "string",
            description:
              "For request: why this project needs proxied access to the secret.",
          },
        },
        required: ["operation"],
      },
      run: (input) => secretsCommand(session, input),
    },
  ];
}

export function coordinatorTools(session: SessionContext): HostTool[] {
  const tools: HostTool[] = [
    ...discoveryTools(session),
    ...projectTools(session),
    ...conversationTools(session),
    ...searchTools(session.model, {
      fallbackEnabled: isSearchFallbackEnabled(session),
    }),
    lookCommand(() => session.coordinatorTarget),
    session.previewTool,
  ];
  // A refusal reads the same with --json: its text as error.
  return tools.map((tool) => ({
    ...tool,
    run: async (input, call) => {
      const result = await tool.run(input, call);
      const answer = typeof result === "string" ? { content: result } : result;
      return answer.isError && answer.data === undefined
        ? { ...answer, data: { error: answer.content } }
        : answer;
    },
  }));
}

async function executeCommand(
  session: SessionContext,
  given: Record<string, unknown>,
): Promise<ToolResult> {
  const { minutes, ...asked } = given;
  if (minutes !== undefined && !(typeof minutes === "number" && minutes > 0))
    return refused("minutes is a number of minutes above 0.");
  const step = stepFor(session, asked);
  const input = step ? { ...asked, step } : asked;
  const called = {
    plugin: asked["plugin"],
    action: asked["action"],
    ...(typeof input["step"] === "string" ? { step: input["step"] } : {}),
  };
  const epoch = session.stopEpoch;
  const pause = await executePause(
    session.catalog,
    adapter(session, undefined, undefined, epoch),
    input,
  );
  if (session.isClosed || session.isStopping || session.stopEpoch !== epoch) {
    return refused(session.isClosed ? "session_closed" : "session_stopping");
  }
  if (typeof pause === "string") return refused(pause);
  if (pause !== undefined) {
    const question = await session.project.ask({
      asked: { plugin: pause.plugin, action: pause.action, input: pause.input },
      resume: { mode: pause.resume, call: input },
    });
    return {
      content: `Opened ${pause.plugin} ${pause.action} for the person. ${ENDED}`,
      data: { ...called, card: question.id },
    };
  }
  // What the action's start began, for the answer as data.
  let started: Started | undefined;
  const project = adapter(session, undefined, minutes, epoch);
  const ran = await execute(
    session.catalog,
    {
      ...project,
      start: async (...args) => (started = await project.start(...args)),
    },
    input,
  );
  if (ran.isError) return ran;
  return {
    ...ran,
    data: {
      ...called,
      agents: (started?.runs ?? []).map(({ runId, concept }) => ({
        id: runId,
        status: "running",
        ...(concept ? { concept } : {}),
      })),
      notStarted: started?.notStarted ?? [],
    },
  };
}

/** discover's answer as data: each plugin it names, with its actions, or a ready-made plan's steps. */
function discoverData(
  catalog: Catalog,
  asked: typeof Discover.infer,
  plugins: ResolvedPluginSettings,
) {
  return {
    plugins: foundBy(catalog.plugins, asked)
      .filter(
        ({ builder }) =>
          asked.plugin !== undefined || !isTurnedOff(plugins, builder.handle),
      )
      .map((plugin) => ({
        plugin: plugin.builder.handle,
        label: plugin.label,
        ...(isDirectorPlugin(plugin)
          ? {
              actions: plugin.actions
                .filter(
                  (action) =>
                    asked.action === undefined ||
                    action.action === asked.action,
                )
                .map(({ action, kind, when }) => ({ action, kind, when })),
            }
          : {
              steps: plugin.builder.steps.map((step) =>
                "kind" in step
                  ? { title: step.title, kind: step.kind }
                  : {
                      plugin: step.plugin,
                      action: step.action,
                      ...(step.title ? { title: step.title } : {}),
                    },
              ),
            }),
      })),
  };
}

export {
  FEEDBACK_APPROVE_LABEL,
  handleSetPlanAnswer,
  PLAN_CHANGE_APPROVE_LABEL,
  PLAN_CHANGE_KEEP_LABEL,
  savePlan,
};
