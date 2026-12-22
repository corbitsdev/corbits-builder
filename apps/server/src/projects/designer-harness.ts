import { spyOn } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import { runCall } from "@corbits-builder/isolation/host";
import { actionSteps } from "@corbits-builder/plan";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { clearInputsCache } from "./inputs.ts";
import { makeStubTarget, openTestSession } from "./session-mbt-harness.ts";
import { Session } from "./session.ts";
import { need } from "./shared.ts";

type Sent = Awaited<ReturnType<aiModule.BuilderAgent["send"]>>;

const REPORT = { status: "completed" } as Sent["report"];
const CANCELLED = { status: "cancelled" } as Sent["report"];

/** A designer at work, whose model a test plays. */
type Designer = {
  /** What it was sent, turn by turn. */
  heard: readonly string[];
  out: string;
  /** Writes its design, or with null a page that has no DESIGN.md, and replies. */
  finish: (reply?: string, design?: string | null) => void;
  /** Ends its turn as the model did. */
  end: (sent: Partial<Sent>) => void;
};

/**
 * A project worked by the coordinator's own commands, whose designers start in every way but their
 * sandbox and their model, which a test plays through `designer`. No other agent starts.
 */
export async function openDesigning(
  projectId: string,
  formFactor?: unknown,
  pluginSettings?: ResolvedPluginSettings,
) {
  const dataDirectory = await mkdtemp(join(tmpdir(), "builder-designing-"));
  const forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
  const { session } = await openTestSession({
    projectId,
    dataDirectory,
    forwarder,
    ...(pluginSettings ? { pluginSettings: () => pluginSettings } : {}),
  });
  const cwd = session.coordinatorWorkspace;
  await mkdir(cwd, { recursive: true });
  session.coordinatorTarget.hostPath = (path, from) => resolve(from, path);
  session.coordinatorTarget.link = async (name, host) => {
    await mkdir(dirname(join(cwd, name)), { recursive: true });
    await symlink(host, join(cwd, name));
  };

  const runs = () => session.project.data.runs;
  const designers = new Map<string, Designer>();
  // The form factors whose sandbox does not open.
  const broken = new Set<string>();
  const sandbox = spyOn(Session.prototype, "sandbox").mockImplementation(
    async (root) => {
      const run = runs().find(({ runId }) => root.endsWith(runId));
      if (
        run?.role !== "designer" ||
        run.formFactors?.some((key) => broken.has(key))
      )
        throw new Error("no room for a sandbox");
      return { target: makeStubTarget(), close: async () => {} };
    },
  );
  const agent = spyOn(aiModule, "createBuilderAgent").mockImplementation(
    (options) => {
      const runId = need(options.labels?.["childKey"]?.split("/").at(-1));
      const heard: string[] = [];
      let turn = Promise.withResolvers<Sent>();
      const end = (sent: Partial<Sent>) =>
        turn.resolve({ reply: "", report: REPORT, ...sent } as Sent);
      const out = join(session.workspaceOf(session.run(runId)), "out");
      const write = async (text: string | null) => {
        await mkdir(out, { recursive: true });
        await writeFile(join(out, "index.html"), text ?? "");
        if (text !== null)
          await writeFile(join(out, "DESIGN.md"), `# ${text}\n`);
      };
      designers.set(runId, {
        heard,
        out,
        finish: (said = "It has a home screen.", design = `By ${runId}`) => {
          void (async () => {
            await write(design);
            end({ reply: said });
          })();
        },
        end,
      });
      return {
        runId: undefined,
        director: options.director,
        send: (message) => {
          if (heard.push(message) > 1) turn = Promise.withResolvers<Sent>();
          return turn.promise;
        },
        cancel: async () => end({ report: CANCELLED }),
        close: async () => end({ report: CANCELLED }),
      } as aiModule.BuilderAgent;
    },
  );

  const builder = (...argv: string[]) =>
    runCall(coordinatorTools(session), { plugin: "", argv, stdin: "", cwd });
  const save = async (values: unknown) => {
    await writeFile(join(cwd, "values.json"), JSON.stringify(values));
    const saved = await builder("files", "save", "--values", "values.json");
    if (saved.err !== undefined) throw new Error(saved.err);
  };
  if (formFactor !== undefined)
    await save({ "design.form-factor": formFactor });

  const until = async (ready: () => boolean) => {
    const by = Date.now() + 3000;
    while (!ready()) {
      if (Date.now() > by) throw new Error("it never came to that");
      await Bun.sleep(2);
    }
  };
  /** What the coordinator was told of its agents, in order. */
  const notes = () =>
    session.project
      .history()
      .flatMap((event) => (event.type === "note" ? [event.text] : []));

  return {
    session,
    dataDirectory,
    builder,
    save,
    designers,
    broken,
    until,
    notes,
    /** Puts a ready-made plan on the project, past its optional screens and the look. */
    adopt: async (handle: string) => {
      await builder("set_plan", "--plan", handle);
      const plan = need(session.project.data.plan);
      const skipped = {
        by: "person" as const,
        why: "Chosen",
        at: "2026-01-01",
      };
      await session.project.record({
        type: "plan.saved",
        plan: {
          ...plan,
          steps: plan.steps.map((step) =>
            "action" in step &&
            ["design-application", "decide-layout", "sign-off"].includes(
              step.action,
            )
              ? { ...step, skipped }
              : step,
          ),
        },
      });
    },
    /** The notes once there are this many and no more are coming. */
    settled: async (count: number) => {
      await until(() => notes().length >= count);
      await Bun.sleep(30);
      return notes();
    },
    mockup: (input: Record<string, unknown> = {}) =>
      builder(
        "execute",
        "designer",
        "mockup",
        "--input",
        JSON.stringify({
          instruction:
            "Design a running tracker that shows today's run and past runs.",
          lookIdeas: "Left to us.",
          concepts: [{ label: "Workbench", direction: "Plain and dense." }],
          audience: "Runners.",
          screens: ["home: today's run"],
          ...input,
        }),
      ),
    /** The designer of a form factor, the last to start for it. */
    designer: (key: string) => {
      const run = need(
        runs().findLast(({ formFactors }) => formFactors?.join() === key),
      );
      return { run, ...need(designers.get(run.runId)) };
    },
    filed: () =>
      session.project.data.artifacts
        .filter(({ kind }) => kind === "design_option")
        .map(({ title, versions }) => [title, versions.length] as const),
    steps: () =>
      Object.fromEntries(
        actionSteps(session.planSteps()).map(({ id, title, action, state }) => [
          session.project.data.plan?.steps.some(
            (step) => step.id === id && "plan" in step,
          )
            ? action
            : title,
          state,
        ]),
      ),
    close: async () => {
      await session.close();
      sandbox.mockRestore();
      agent.mockRestore();
      forwarder.stop();
      clearInputsCache(cwd);
      await rm(dataDirectory, { recursive: true, force: true });
    },
  };
}
