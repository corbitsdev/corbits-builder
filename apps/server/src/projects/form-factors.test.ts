import { afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import { runCall } from "@corbits-builder/isolation/host";
import type { ArtifactListItem } from "@corbits-builder/schemas/artifact";
import { Router } from "../auth/router.ts";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { mountArtifactRoutes } from "./artifact-routes.ts";
import { readFiled } from "./files.ts";
import { clearInputsCache } from "./inputs.ts";
import type { RouteContext } from "./project-routes-helpers.ts";
import { makeStubTarget, openTestSession } from "./session-mbt-harness.ts";
import { Session } from "./session.ts";
import { need } from "./shared.ts";

type Sent = Awaited<ReturnType<aiModule.BuilderAgent["send"]>>;
type Files = Record<string, string>;

const PHONE = { is: "phone-app", platform: "ios" };
const WATCH = { is: "watch-app" };
const WEB = { is: "web-app" };
const PHONE_HELD = {
  key: "phone-app-ios",
  label: "Phone app, iOS",
  sizes: [{ name: "phone", width: 390, height: 844 }],
};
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
  /** Leaves these files as the designer started last, ends it, and saves its design. */
  const designer =
    ({ runId } = run(), { end } = last, status = "completed") =>
    async (files: Files) => {
      for (const [path, text] of Object.entries(files)) {
        const at = join(session.workspaceOf(session.run(runId)), "out", path);
        await mkdir(dirname(at), { recursive: true });
        await writeFile(at, text);
      }
      end(status);
      while (session.run(runId).status === "running") await Bun.sleep(2);
      return builder("files", "save", `agents/${runId}/out`);
    };
  const design = () =>
    need(project.data.artifacts.find(({ kind }) => kind === "design_option"));
  const router = new Router();
  mountArtifactRoutes(router, "", {
    withRecord: (handler) => (request, params, url) =>
      handler({ projectId } as never, request, url, params),
    withSession: (handler) => (request, params, url) =>
      handler(session, request, url, params),
    changes: (handler) => handler,
    conversationSnapshot: async () => ({ data: project.data }) as never,
  } as Partial<RouteContext> as RouteContext);

  const listed = async () => {
    const response = await router.handle(
      new Request("http://localhost/artifacts"),
    );
    const { artifacts } = (await need(response).json()) as {
      artifacts: ArtifactListItem[];
    };
    return artifacts.find(({ kind }) => kind === "design_option")?.files;
  };

  return {
    values: () => project.data.values,
    runs: () => project.data.runs.length,
    /** What the last agent started was told: its own prompt, then its assignment. */
    told: () => `${last.prompt}\n\n${run().assignment}`,
    assignment: () => need(run().assignment),
    input: (path: string) =>
      Bun.file(join(session.workspaceOf(run()), ".inputs", path)).text(),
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
    /** The person picks one of the quick designs. */
    chooseLook: async (id: string) => {
      await builder("execute", "designer", "design-application");
      await session.answer(need(project.openQuestions()[0]).id, {
        output: { path: "quick", design: id },
      });
    },
    designer,
    /** The designer leaves these files and ends, and the coordinator saves its design. */
    designed: (files: Files) => designer()(files),
    files: async () => {
      const { files } = need(design().versions.at(-1));
      return Object.fromEntries(
        Object.entries(await readFiled(session.core, need(files))).map(
          ([path, bytes]) => [path, new TextDecoder().decode(bytes)],
        ),
      );
    },
    /** The form factors of the design as the web app is given it, for the review and the pane. */
    served: async () => (await listed())?.formFactors,
    pictures: async () => (await listed())?.shots,
    approve: async () => {
      await builder("execute", "designer", "review");
      const { artifactId: option, versions } = design();
      const { version } = need(versions.at(-1));
      await session.answer(need(project.openQuestions()[0]).id, {
        output: { decision: "approved", option, version },
      });
    },
    stop: () => builder("agents", "stop", run().runId),
  };
}

/** What a designer leaves for one form factor: a page with one screen, and its picture. */
const screens = (key: string, words = "today"): Files => ({
  [`form-factors/${key}/index.html`]: `<section data-screen="home">${words}</section>`,
  [`form-factors/${key}/styles.css`]: `/* ${key} */`,
  [`.shots/${key}__home.png`]: `PNG ${words}`,
});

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

test("a written form factor sent again for another platform keeps the one it has", async () => {
  const project = await open("proj-desktop");
  const desktop = {
    is: "desktop-app",
    label: "Desktop app",
    rules: "# Desktop app",
    sizes: [{ name: "window", width: 1280, height: 800 }],
  };
  const on = (platform: string) => ({
    ...desktop,
    platform,
    platforms: { [platform]: `# ${platform}` },
  });
  await project.mockup([on("macos")]);
  await project.designed({ ...SHARED, ...screens("desktop-app-macos") });
  await project.approve();
  const added = await project.mockup([on("windows")]);
  expect(added).toContain(
    "is for: Desktop app, macos; Desktop app, windows. Kept",
  );
  await project.designed(screens("desktop-app-windows"));
  expect(await project.pictures()).toEqual([
    ".shots/desktop-app-macos__home.png",
    ".shots/desktop-app-windows__home.png",
  ]);
  expect(await project.files()).toMatchObject(screens("desktop-app-macos"));

  // One kept with no platform cannot stay once it has some, and only a drop takes it away.
  const panel = { ...desktop, is: "panel", label: "Panel" };
  await project.mockup([panel]);
  await project.stop();
  const before = project.values();
  const onMac = { ...on("macos"), is: "panel", label: "Panel" };
  expect(await project.mockup([onMac])).toContain(
    'drop it: {"is":"panel","drop":true}',
  );
  expect(project.values()).toEqual(before);
  const web = await project.mockup([onMac, { is: "panel", drop: true }, WEB]);
  // Each one this call did not name comes with the entry that drops it.
  const drops = web.match(/\{ "is": [^}]+\}/g) ?? [];
  expect(drops).toHaveLength(2);
  await project.stop();
  expect(
    await project.mockup([
      WEB,
      onMac,
      ...drops.map((drop) => JSON.parse(drop)),
    ]),
  ).toContain("The project is for: Panel, macos; Web app).");
});

test("a design is filed for what its designer was started for, whatever a later look is for", async () => {
  const project = await open("proj-looks");
  await project.mockup([PHONE], { idea: true });
  const phoneDesigner = project.designer();
  await project.mockup([WEB], { idea: true, label: "Friendly" });
  expect(project.runs()).toBe(2);
  await phoneDesigner({ ...SHARED, ...screens("phone-app-ios") });
  expect(await project.served()).toEqual([PHONE_HELD]);
});

test("the idea a person picks grows into every screen of each form factor", async () => {
  const project = await open("proj-idea");
  await project.mockup([PHONE, WATCH], { idea: true });
  expect(project.assignment()).toContain(
    "one static screen for each form factor (Phone app, iOS (phone-app-ios), Watch app (watch-app))",
  );
  await project.designed({
    ...SHARED,
    ...screens("phone-app-ios"),
    ...screens("watch-app"),
  });

  // The call for the full design does not name the form factors again.
  await project.mockup();
  expect(project.assignment()).not.toContain("is an idea");
  expect(project.assignment()).toContain("in out/form-factors/phone-app-ios/");
  expect(project.assignment()).toContain("in out/form-factors/watch-app/");
  const grown = {
    ...screens("phone-app-ios", "today and history"),
    ...screens("watch-app", "today and pause"),
  };
  await project.designed(grown);
  expect(await project.files()).toMatchObject(grown);
});

test("a look the person chooses after the first design reaches every form factor", async () => {
  const project = await open("proj-look");
  await project.mockup([PHONE, WATCH]);
  await project.designed({
    ...SHARED,
    ...screens("phone-app-ios"),
    ...screens("watch-app"),
  });
  await project.chooseLook("quiet");
  await project.mockup();
  expect(project.assignment()).toContain(
    "copy .inputs/start/tokens.css over it, then fit every form factor's screens to it",
  );
  // The look's own layout is a web page's, sidebar and all.
  expect(project.assignment()).not.toContain("comes with a layout");
  const chosen = await project.input("start/tokens.css");
  expect(chosen).toContain("/* The person's chosen design. */");
  const fitted = {
    "tokens.css": chosen,
    ...screens("phone-app-ios", "quiet"),
    ...screens("watch-app", "quiet"),
  };
  await project.designed(fitted);
  expect(await project.files()).toMatchObject(fitted);
});
