import { afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import { runCall } from "@corbits-builder/isolation/host";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { clearInputsCache } from "./inputs.ts";
import { makeStubTarget, openTestSession } from "./session-mbt-harness.ts";
import { Session } from "./session.ts";
import { need } from "./shared.ts";

type Sent = Awaited<ReturnType<aiModule.BuilderAgent["send"]>>;
type Files = Record<string, string>;

const PHONE = { is: "phone-app", platform: "ios" };
const WATCH = { is: "watch-app" };
const WEB = { is: "web-app" };
const SHARED = {
  "tokens.css": ":root { --ink: black }",
  "DESIGN.md": "# Tracker\n\nIts screens.\n",
};
const WEB_PAGE = { ...SHARED, "index.html": "<main>Today</main>" };

const cleanups: (() => Promise<void>)[] = [];

beforeAll(async () => {
  await migrate();
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/**
 * A project worked by the coordinator's own commands. Its agents start in every way but their
 * sandbox and their model: a test reads what each is told and leaves the files it would make.
 */
async function open(projectId: string) {
  const dataDirectory = await mkdtemp(join(tmpdir(), "builder-form-factors-"));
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
  });
  const cwd = session.coordinatorWorkspace;
  await mkdir(cwd, { recursive: true });
  session.coordinatorTarget.hostPath = (path, from) => resolve(from, path);
  session.coordinatorTarget.link = async (name, host) => {
    await mkdir(dirname(join(cwd, name)), { recursive: true });
    await symlink(host, join(cwd, name));
  };
  const sandbox = spyOn(Session.prototype, "sandbox").mockImplementation(
    async () => ({ target: makeStubTarget(), close: async () => {} }),
  );
  let last = { prompt: "", end: (_status: string) => {} };
  const agent = spyOn(aiModule, "createBuilderAgent").mockImplementation(
    (options) => {
      const turn = Promise.withResolvers<Sent>();
      const end = (status: string) =>
        turn.resolve({ reply: "Done.", report: { status } } as Sent);
      const { systemPrompt } = options;
      last = {
        prompt:
          typeof systemPrompt === "function"
            ? (systemPrompt as () => string)()
            : systemPrompt,
        end,
      };
      return {
        runId: undefined,
        director: options.director,
        send: () => turn.promise,
        cancel: async () => end("cancelled"),
        close: async () => end("cancelled"),
      } as aiModule.BuilderAgent;
    },
  );
  cleanups.push(async () => {
    await session.close();
    sandbox.mockRestore();
    agent.mockRestore();
    forwarder.stop();
    clearInputsCache(cwd);
    await rm(dataDirectory, { recursive: true, force: true });
  });

  const { project } = session;
  const builder = async (...argv: string[]) => {
    const call = { plugin: "", argv, stdin: "", cwd };
    const said = await runCall(coordinatorTools(session), call);
    return said.out ?? said.err ?? "";
  };
  const start = (plugin: string, action: string, input: object) =>
    builder("execute", plugin, action, "--input", JSON.stringify(input));
  const run = () => need(project.data.runs.at(-1));

  return {
    values: () => project.data.values,
    runs: () => project.data.runs.length,
    /** What the last agent started was told: its own prompt, then its assignment. */
    told: () => `${last.prompt}\n\n${run().assignment}`,
    assignment: () => need(run().assignment),
    mockup: (
      formFactors?: unknown[],
      { label = "Workbench", ...more }: { idea?: true; label?: string } = {},
    ) =>
      start("designer", "mockup", {
        instruction: "Design a running tracker with today's run.",
        lookIdeas: "Left to us.",
        concepts: [{ label, direction: "Plain and dense." }],
        audience: "Runners.",
        screens: ["home: today's run"],
        ...(formFactors && { formFactors }),
        ...more,
      }),
    /** A web page saved as a design before the project named any form factor. */
    olderDesign: async (files: Files) => {
      for (const [path, text] of Object.entries(files))
        await Bun.write(join(cwd, "older", path), text);
      return builder(
        "files",
        "save",
        "older",
        "--kind",
        "design_option",
        "--title",
        "Workbench",
      );
    },
    /** The coordinator writes a document of a kind of its own. */
    document: async (kind: string) => {
      await Bun.write(join(cwd, `${kind}.md`), "# Notes");
      return builder("files", "save", `${kind}.md`, "--kind", kind);
    },
  };
}

test("a project's first design is refused until the call says what screens it is for", async () => {
  const project = await open("proj-first");
  // Notes on the look are no design, whatever their kind is called.
  expect(await project.document("design_system")).toContain("design_system");
  expect(await project.mockup()).toMatch(
    /Give formFactors: .+ Ask the person when it is unclear\./,
  );
  expect(project.runs()).toBe(0);
  await project.mockup(["phone-app-ios"]);
  expect(project.values()["design.form-factor"]).toEqual([PHONE]);
  expect(project.assignment()).toContain("out/form-factors/phone-app-ios/");
  expect(project.assignment()).not.toContain("web-app");

  // One with a design and nothing saved is for the web, which a watch app is added to.
  const older = await open("proj-older");
  await older.olderDesign(WEB_PAGE);
  await older.mockup([WATCH]);
  expect(older.values()["design.form-factor"]).toEqual([WEB, WATCH]);
});
