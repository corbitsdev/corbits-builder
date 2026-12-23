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
const WATCH_HELD = {
  key: "watch-app",
  label: "Watch app",
  sizes: [{ name: "watch", width: 198, height: 242 }],
};
const SHARED = {
  "tokens.css": ":root { --ink: black }",
  "DESIGN.md": "# Tracker\n\nIts screens.\n",
};
const WEB_PAGE = { ...SHARED, "index.html": "<main>Today</main>" };
const BUILD = "Build the running tracker with today's run on the first screen.";
const CHANGE = "Make the pace figure larger on the first screen.";
const WEB_RULE = "from 390px to 1280px";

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
    /** A file of the approved design, as the coder finds it in its workspace. */
    given: (path: string) =>
      Bun.file(join(session.workspaceOf(run()), ".builder", path)).text(),
    /** What the coordinator reads of the project before it plans the build. */
    map: async (ready: string) => {
      const map = Bun.file(join(cwd, ".builder/MAP.md"));
      while (!(await map.exists()) || !(await map.text()).includes(ready))
        await Bun.sleep(5);
      return map.text();
    },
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
    runId: () => run().runId,
    /** The designer leaves these files and ends, and the coordinator saves its design. */
    designed: (files: Files) => designer()(files),
    /** The designer pauses before it leaves anything, and the coordinator saves what is there. */
    pausedEmpty: () => designer(undefined, undefined, "cancelled")({}),
    status: () => run().status,
    /** Another agent takes the design over from the designer started last, which is stopped. */
    takeOver: async () => {
      await builder("agents", "stop", run().runId);
      const kept = ["--kind", "design_option", "--title", "Workbench"];
      return builder("agents", "start", "Finish the design.", ...kept);
    },
    versions: () => {
      const { version, files } = need(design().versions.at(-1));
      return { design: version, folder: files?.version };
    },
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
    approved: () => session.facts().facts.has("design_chosen"),
    build: () => start("coder", "build", { instruction: BUILD }),
    change: () => start("coder", "change", { instruction: CHANGE }),
    stop: () => builder("agents", "stop", run().runId),
    keepApp: () => {
      const content = JSON.stringify({ files: { "README.md": "# Tracker" } });
      return project.file({ kind: "app", title: "App", content });
    },
  };
}

/** What a designer leaves for one form factor: a page with one screen, and its picture. */
const screens = (key: string, words = "today"): Files => ({
  [`form-factors/${key}/index.html`]: `<section data-screen="home">${words}</section>`,
  [`form-factors/${key}/styles.css`]: `/* ${key} */`,
  [`.shots/${key}__home.png`]: `PNG ${words}`,
});

test("an iPhone app is designed, recorded and built as a phone app", async () => {
  const project = await open("proj-phone");
  await project.mockup(["phone-app", "phone-app-android"]);
  expect(project.values()["design.form-factor"]).toEqual([
    { is: "phone-app", platform: "android" },
    PHONE,
  ]);
  await project.stop();
  await project.mockup([{ is: "phone-app-android", drop: true }]);
  expect(project.values()["design.form-factor"]).toEqual([PHONE]);
  const told = project.told();
  expect(told).toContain("Phone app, iOS (phone-app-ios), phone 390x844");
  expect(told).toContain("--width 390 --height 844");
  expect(told).toContain("never draw a device");
  expect(told).not.toContain(WEB_RULE);
  const rules = ".inputs/form-factor/phone-app-ios";
  expect(told).toContain(`${rules}/FORM-FACTOR.md and ${rules}/PLATFORM.md`);
  expect(await project.input("form-factor/phone-app-ios/PLATFORM.md")).toMatch(
    /^# iOS/,
  );
  expect(await project.input("start/DESIGN.md")).toContain(
    "`form-factors/<form factor>/index.html#/<name>`",
  );

  await project.designed({ ...SHARED, ...screens("phone-app-ios") });
  expect(await project.served()).toEqual([PHONE_HELD]);

  await project.approve();
  await project.map(
    'Phone app, iOS (phone-app-ios), phone 390x844: approved in design "Workbench" v1',
  );
  await project.build();
  expect(project.assignment()).toContain(
    'Phone app, iOS (phone-app-ios), phone 390x844, in design "Workbench" version 1: .builder/form-factors/phone-app-ios/index.html',
  );
  expect(project.assignment()).toContain(
    "Build from the mockups listed below alone, each at all of its listed sizes, on the stack agreed with the person",
  );
});

test("one designer makes a phone app and a watch app, and one approval covers both", async () => {
  const project = await open("proj-both");
  expect(await project.mockup([PHONE, WATCH])).toContain(
    "The project is for: Phone app, iOS; Watch app).",
  );
  expect(project.runs()).toBe(1);
  expect(project.told()).toContain("out/form-factors/phone-app-ios/");
  expect(project.told()).toContain("out/form-factors/watch-app/");
  const made = {
    ...screens("phone-app-ios", "history"),
    ...screens("watch-app", "pause"),
  };
  await project.designed({
    ...SHARED,
    ...made,
    ".shots/home.png": "PNG of neither",
  });
  expect(await project.served()).toEqual([PHONE_HELD, WATCH_HELD]);
  expect(await project.pictures()).toEqual([
    ".shots/phone-app-ios__home.png",
    ".shots/watch-app__home.png",
  ]);

  await project.approve();
  await project.build();
  expect(project.assignment()).toContain(
    ".builder/form-factors/phone-app-ios/",
  );
  expect(project.assignment()).toContain(
    'Watch app (watch-app), watch 198x242, in design "Workbench" version 1: .builder/form-factors/watch-app/',
  );
  for (const key of ["phone-app-ios", "watch-app"]) {
    const page = `form-factors/${key}/index.html`;
    expect(await project.given(page)).toBe(need(made[page]));
  }
});

test("a project designed before form factors is asked what it is for, and as a web app alone is designed and built as it was, its coder told one line more", async () => {
  const project = await open("proj-web");
  await project.olderDesign(WEB_PAGE);
  await project.approve();
  await project.build();
  const plain = project.assignment();
  expect(plain).not.toMatch(/form.factor/i);
  await project.stop();
  expect(await project.mockup()).toMatch(
    /No designer was started\. Give formFactors: .+ Ask the person when it is unclear\./,
  );
  await project.mockup([WEB]);
  expect(project.told()).toContain(WEB_RULE);
  expect(project.told()).not.toMatch(/form.factor/i);
  await project.designed({ ...WEB_PAGE, "index.html": "<main>Now</main>" });
  expect(await project.files()).toEqual({
    ...WEB_PAGE,
    "index.html": "<main>Now</main>",
  });
  expect(await project.served()).toBeUndefined();
  await project.approve();
  const map = await project.map("(approved v2) design");
  expect(map).toContain("is designed and approved before it is built: start");
  await project.build();
  const line =
    '\n  - Web app (web-app), desktop 1280x800, phone 390x844, in design "Workbench" version 2: .builder/index.html is the mockup of its screens.';
  expect(project.assignment()).toContain(line);
  expect(project.assignment().replace(line, "")).toBe(
    plain.replace("(version 1)", "(version 2)"),
  );
});

test("a design approved before form factors stays approved once web-app is saved, for a build and a change", async () => {
  const project = await open("proj-existing");
  const page = (look: string) => `<link rel="stylesheet" href="${look}">`;
  await project.olderDesign({
    ...WEB_PAGE,
    "index.html": page("./tokens.css"),
    ".shots/home.png": "PNG web",
  });
  await project.approve();
  // The next call for the design saves the web app. It is stopped, so the old design stands.
  await project.mockup([WEB]);
  await project.stop();
  expect(project.values()["design.form-factor"]).toEqual([WEB]);
  expect(project.approved()).toBe(true);
  await project.build();
  expect(project.assignment()).toContain("Web app (web-app)");
  await project.stop();
  await project.keepApp();
  await project.change();
  expect(project.assignment()).toContain("Web app (web-app)");
  expect(project.assignment()).toContain(CHANGE);
  await project.stop();
  // A watch app beside it moves its page to a folder, still linked to the look they share.
  await project.mockup([WATCH]);
  expect(project.values()["design.form-factor"]).toEqual([WEB, WATCH]);
  // A form factor without pictures has nothing for the person to review, so it is not saved. The
  // coordinator only reads the designer's folder, so it asks for the design again.
  const { [".shots/watch-app__home.png"]: shot, ...unshot } =
    screens("watch-app");
  const runId = project.runId();
  expect(
    await project.designed({
      ...unshot,
      ".shots/watch-app/home.png": need(shot),
    }),
  ).toBe(
    `Nothing to save: Watch app (watch-app) has no pictures for the person to review. These are of no form factor: .shots/watch-app/home.png. One of each screen belongs at .shots/watch-app__<screen>.png. Only ${runId} changes its folder: continue it if it paused, or ask for the design again under the same label, with these paths. Then save what it leaves.`,
  );
  expect(project.versions().design).toBe(1);
  expect(await project.mockup([WATCH])).toStartWith("Started designer mockup");
  await project.designed(screens("watch-app"));
  const files = await project.files();
  expect(files["form-factors/web-app/index.html"]).toBe(
    page("../../tokens.css"),
  );
  expect(files[".shots/web-app__home.png"]).toBe("PNG web");
  // Without the watch it is one web page again, at the root and linked to the look beside it.
  await project.mockup([{ ...WATCH, drop: true }]);
  await project.designed({});
  expect(await project.files()).toEqual({
    ...SHARED,
    "index.html": page("tokens.css"),
    ".shots/home.png": "PNG web",
  });
});

test("a design another agent finishes is reviewed and built as its designer's would be", async () => {
  for (const [given, pages] of [
    [[PHONE], screens("phone-app-ios")],
    [[WEB, PHONE], { ...screens("web-app"), ...screens("phone-app-ios") }],
  ] as const) {
    const project = await open("proj-takeover");
    await project.mockup([...given]);
    const phone = "form-factors/phone-app-ios/index.html";
    const start = { [phone]: await project.input(`start/${phone}`) };
    await project.takeOver();
    expect(await project.designed({ ...SHARED, ...start })).toContain(
      "Nothing to save",
    );
    await project.designed({ ...SHARED, ...pages });
    expect(await project.served()).toHaveLength(given.length);
    await project.approve();
    await project.build();
    for (const path of Object.keys(pages).filter((each) => each.endsWith("l")))
      expect(project.assignment()).toContain(`.builder/${path}`);
    expect(project.assignment()).not.toContain("no approved design");
    await project.stop();
    // The next designer starts from the same pages, each still in its own folder.
    await project.mockup();
    await project.designed({});
    expect(await project.files()).toMatchObject(pages);
    expect(project.versions()).toEqual({ design: 1, folder: 1 });
    await need(cleanups.pop())();
  }
});

test("a coder builds from the listed mockups alone, each at all its sizes", async () => {
  const project = await open("proj-scope");
  await project.mockup([WEB, WATCH]);
  await project.designed({
    ...SHARED,
    ...screens("web-app"),
    ...screens("watch-app"),
  });
  await project.approve();
  await project.mockup([{ ...WATCH, drop: true }, PHONE]);
  await project.stop();
  await project.build();
  const coder = project.assignment();
  expect(coder).toContain(
    'desktop 1280x800, phone 390x844, in design "Workbench" version 1: .builder/form-factors/web-app/index.html',
  );
  expect(coder).toContain("no approved design yet: Phone app, iOS");
  expect(coder).not.toMatch(/from phone to desktop|watch|build only/i);
});

test("a watch app switched to the web is not a web design until its page is made", async () => {
  const project = await open("proj-switch");
  await project.mockup([WATCH]);
  await project.designed({ ...SHARED, ...screens("watch-app") });
  await project.approve();
  await project.mockup([{ ...WATCH, drop: true }, WEB]);
  expect(await project.pausedEmpty()).toMatch(
    /They belong in index\.html\. Only \S+ changes its folder: continue it if it paused, or ask for the design again/,
  );
  expect(project.versions()).toEqual({ design: 1, folder: 1 });
  expect(project.status()).toBe("paused");
  // The web page is made in the look the watch had, at the design's root.
  const page = { "index.html": WEB_PAGE["index.html"] };
  await project.designed(page);
  const files = await project.files();
  expect(files).toMatchObject({ ...page, "tokens.css": SHARED["tokens.css"] });
  expect(Object.keys(files).join()).not.toContain("watch");
  await project.approve();
  await project.build();
  expect(project.assignment()).toContain(".builder/index.html is the mockup");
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

test("a kind of screen Builder lacks is refused with how to write it, then used as written", async () => {
  const project = await open("proj-custom");
  const refused = await project.mockup(["menu-bar-panel", "web-app", "tv"]);
  expect(refused).toContain(
    "menu-bar-panel is not a form factor. tv is not a form factor. The form factors are",
  );
  expect(refused).toContain("# Write a form factor");
  expect(project.runs()).toBe(0);
  const panel = {
    is: "menu-bar-panel",
    label: "Menu bar panel",
    rules: "# Menu bar panel\n\n- One column.",
    sizes: [{ name: "panel", width: 360, height: 20 }],
  };
  // One written whole says what the preview draws around it, and has a size that can be shown.
  expect(await project.mockup([panel])).toContain(
    "menu-bar-panel has no frame, so the preview would show it in a plain box. Give it frame: the name of one of Builder's frames, which are mac-menu-bar and mac-window, or one you write as an object with html, width, height, left and top.",
  );
  expect(await project.mockup([{ ...panel, frame: "mac-menu-bar" }])).toContain(
    "must be at least 64",
  );
  expect(project.values()).toEqual({});

  const wide = { name: "wide", width: 400, height: 480 };
  panel.sizes = [{ name: "panel", width: 360, height: 480 }, wide];
  // What the preview draws around it is the project's own too, and has room for the screen.
  const html = "<style>body{margin:0;background:#e8e8ec}</style>";
  const small = { html, width: 560, height: 500, left: 100, top: 36 };
  expect(await project.mockup([{ ...panel, frame: small }])).toContain(
    "menu-bar-panel's frame is 560x500, and its screen, 360x480 at left 100 and top 36, reaches outside it. Make the frame larger or move the screen.",
  );
  expect(project.values()).toEqual({});
  expect(await project.mockup([{ ...panel, frame: "tv-stand" }])).toContain(
    "tv-stand is not one of Builder's frames, which are mac-menu-bar and mac-window. Name one of them, or write the frame as an object.",
  );
  expect(project.values()).toEqual({});
  const pro = {
    is: "iphone-17-pro",
    platform: "ios",
    basedOn: "phone-app",
    label: "iPhone 17 Pro",
    sizes: [{ name: "pro", width: 402, height: 874 }],
  };
  expect(await project.mockup([{ ...pro, frame: "mac-window" }])).toContain(
    "iphone-17-pro is based on one of Builder's form factors, whose device the preview draws. Leave frame out, or write iphone-17-pro whole.",
  );
  expect(project.values()).toEqual({});
  // One of Builder's frames is named, and takes the room it keeps around the first size.
  await project.mockup([{ ...panel, frame: "mac-menu-bar" }, pro]);
  expect(project.values()["design.written-form-factors"]).not.toHaveProperty([
    "menu-bar-panel",
    "platforms",
  ]);
  expect(project.told()).toContain(
    "Menu bar panel (menu-bar-panel), panel 360x480",
  );
  expect(project.told()).toContain(
    "iPhone 17 Pro, iOS (iphone-17-pro-ios), pro 402x874",
  );
  expect(project.told()).not.toContain("390x844");
  const rulesOf = (key: string) =>
    project.input(`form-factor/${key}/FORM-FACTOR.md`);
  expect(await rulesOf("menu-bar-panel")).toBe(panel.rules);
  expect(await rulesOf("iphone-17-pro-ios")).toContain("# Phone app");

  // Saved with the project, so its name is enough from then on.
  await project.designed({
    ...SHARED,
    ...screens("menu-bar-panel"),
    ...screens("iphone-17-pro-ios"),
  });
  // The preview draws one in its frame and one on the device it is based on, so the design records
  // them.
  const menuBar = {
    html: expect.stringContaining('class="slot"') as string,
    width: 524,
    height: 556,
    left: 150,
    top: 36,
    radius: 12,
  };
  expect(await project.served()).toMatchObject([
    { key: "menu-bar-panel", frame: menuBar },
    { key: "iphone-17-pro-ios", basedOn: "phone-app" },
  ]);
  await project.approve();
  expect(
    await project.mockup(["menu-bar-panel", "iphone-17-pro-ios"]),
  ).toContain("Started designer mockup");
  expect(project.told()).toContain("panel 360x480");
  expect(await project.designed({})).toContain(
    "- Menu bar panel (menu-bar-panel): as in version 1;",
  );
  expect(project.versions()).toEqual({ design: 1, folder: 1 });
  // A frame changed later is for the next version, and so is a size. The approved one keeps those it
  // was made at.
  // Another page in the same place: a frame written whole.
  const frame = { ...menuBar, html };
  await project.mockup([{ ...panel, frame }]);
  await project.designed({});
  // The review finds the pictures of an earlier version by its number, which its folder shares.
  expect(project.versions()).toEqual({ design: 2, folder: 2 });
  expect(await project.served()).toMatchObject([
    { key: "menu-bar-panel", frame },
    { key: "iphone-17-pro-ios" },
  ]);
  await project.mockup([{ ...panel, frame: "mac-window" }]);
  await project.designed({});
  expect(await project.served()).toMatchObject([
    {
      key: "menu-bar-panel",
      frame: { width: 424, height: 588, left: 32, top: 68, radius: 0 },
    },
    { key: "iphone-17-pro-ios" },
  ]);
  wide.width = 500;
  await project.mockup([{ ...panel, frame: "mac-window" }]);
  await project.designed({});
  expect(project.versions()).toEqual({ design: 4, folder: 4 });
  expect(await project.served()).toMatchObject([
    { key: "menu-bar-panel", sizes: [{ name: "panel" }, wide] },
    { key: "iphone-17-pro-ios" },
  ]);
  await project.build();
  expect(project.assignment()).toContain(
    'panel 360x480, wide 400x480, in design "Workbench" version 1:',
  );
});

test("a written form factor sent again for another platform keeps the one it has", async () => {
  const project = await open("proj-desktop");
  const desktop = {
    is: "desktop-app",
    label: "Desktop app",
    rules: "# Desktop app",
    sizes: [{ name: "window", width: 1280, height: 800 }],
    frame: "mac-window",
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
  // The drops it prints, sent alone, take away the others and nothing this call named.
  const drops = web.match(/\{ "is": [^}]+\}/g) ?? [];
  expect(drops).toHaveLength(2);
  await project.stop();
  expect(await project.mockup(drops.map((drop) => JSON.parse(drop)))).toContain(
    "The project is for: Panel, macos; Web app).",
  );
});

test("a call drops only what the project had, in any order and when it is sent again", async () => {
  const whole = (is: string) => ({
    is,
    label: is,
    rules: `# ${is}`,
    sizes: [{ name: "window", width: 1280, height: 800 }],
    frame: "mac-window",
  });
  const on = (is: string, platform: string) => ({
    ...whole(is),
    platform,
    platforms: { [platform]: `# ${platform}` },
  });
  const drop = (is: string) => ({ is, drop: true });
  const mac = (is: string) => ({ is, platform: "macos" });
  const cases = [
    {
      had: [on("window", "macos"), on("window", "windows"), whole("panel")],
      call: [on("panel", "macos"), drop("panel"), WEB],
      stays: [mac("panel"), WEB],
    },
    {
      had: [on("window", "windows"), whole("tray")],
      call: [on("window", "macos"), on("tray", "macos"), drop("tray")],
      stays: [mac("window"), mac("tray")],
    },
  ];
  for (const { had, call, stays } of cases)
    for (const dropsFirst of [false, true]) {
      const project = await open("proj-again");
      await project.mockup(had);
      await project.stop();
      const reply = await project.mockup(call);
      const drops = (reply.match(/\{ "is": [^}]+\}/g) ?? []).map((each) =>
        JSON.parse(each),
      );
      const again = dropsFirst ? [...drops, ...call] : [...call, ...drops];
      for (const sent of [again, again]) {
        await project.stop();
        expect(await project.mockup(sent)).toStartWith(
          "Started designer mockup",
        );
        expect(project.values()["design.form-factor"]).toEqual(stays);
      }
      await need(cleanups.pop())();
    }

  // What the call names stays, though the same call drops one of its platforms.
  const android = drop("phone-app-android");
  for (const call of [
    ["phone-app", android],
    [android, "phone-app"],
  ]) {
    const project = await open("proj-both-named");
    await project.mockup(call);
    expect(project.values()["design.form-factor"]).toEqual([
      { is: "phone-app", platform: "android" },
      PHONE,
    ]);
    await need(cleanups.pop())();
  }
});

test("a phone app is built while the watch app waits for its design, and the pass that makes the watch may change the phone", async () => {
  const project = await open("proj-add");
  await project.mockup([PHONE, WATCH]);
  // The designer copies both starting pages, then makes the phone's screens alone.
  const phone = "form-factors/phone-app-ios/index.html";
  const watch = "form-factors/watch-app/index.html";
  const styles = "form-factors/watch-app/styles.css";
  const given = { [styles]: await project.input(`start/${styles}`) };
  expect(given[styles]).toContain("[hidden]");
  const untouched = await project.designed({
    ...SHARED,
    ...given,
    [phone]: await project.input(`start/${phone}`),
    [watch]: await project.input(`start/${watch}`),
  });
  expect(untouched).toContain(`They belong in ${phone} or ${watch}. Only `);
  expect(await project.served()).toBeUndefined();
  const partial = await project.designed(screens("phone-app-ios"));
  expect(partial).toContain("Watch app (watch-app): not designed yet.");
  expect(await project.served()).toEqual([PHONE_HELD]);
  await project.approve();

  // Only the watch is named, and the phone stays, its files as they were.
  expect(await project.mockup([WATCH])).toContain(
    'The project is for: Phone app, iOS; Watch app. Kept from before: Phone app, iOS. If the person no longer wants one, stop this designer and start again with { "is": "phone-app-ios", "drop": true } added to formFactors).',
  );
  const kept = await project.designed({});
  expect(kept).toContain("Phone app, iOS (phone-app-ios): as in version 1");
  expect(kept).toContain("Watch app (watch-app): not designed yet.");
  expect(await project.served()).toEqual([PHONE_HELD]);
  expect(await project.files()).toMatchObject({
    ...SHARED,
    ...screens("phone-app-ios"),
  });
  const both = {
    ...screens("phone-app-ios", "changed"),
    ...screens("watch-app"),
  };
  const saved = await project.designed(both);
  expect(saved).toContain("Phone app, iOS (phone-app-ios): changed since");
  expect(await project.files()).toMatchObject({ ...SHARED, ...both });
  // The watch's screens are not approved yet, so its design holds back only the watch.
  for (const start of [project.build, project.change]) {
    await start();
    expect(project.assignment()).toContain(
      'in design "Workbench" version 1: .builder/form-factors/phone-app-ios/',
    );
    expect(project.assignment()).toContain(
      "Do not build what the project is also for but has no approved design yet: Watch app (watch-app), watch 198x242.\n",
    );
    expect(project.assignment()).not.toContain(
      ".builder/form-factors/watch-app/",
    );
    await project.stop();
    await project.keepApp();
  }
  await project.map(
    "Watch app (watch-app), watch 198x242: no approved design yet",
  );

  await project.approve();
  await project.change();
  expect(project.assignment()).toContain(
    'in design "Workbench" version 2: .builder/form-factors/watch-app/',
  );
  expect(project.assignment()).not.toContain("Do not build");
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

test("a removed form factor is named to neither the designer nor the coder", async () => {
  const project = await open("proj-remove");
  await project.mockup([PHONE, WATCH]);
  await project.designed({
    ...SHARED,
    ...screens("phone-app-ios"),
    ...screens("watch-app"),
  });
  expect(await project.mockup([{ ...WATCH, drop: true }])).toContain(
    "The project is for: Phone app, iOS).",
  );
  expect(project.told()).not.toMatch(/watch|198x242/i);
  await project.designed({});
  expect(await project.served()).toEqual([PHONE_HELD]);
  expect(Object.keys(await project.files()).join()).not.toContain("watch");
  await project.approve();
  await project.build();
  expect(project.assignment()).toContain("phone-app-ios");
  expect(project.assignment()).not.toMatch(/watch|198x242/i);
  await project.stop();
  // Back to a web page alone: until one is approved, the phone's design is not the one to build.
  await project.mockup([WEB, { ...PHONE, drop: true }]);
  await project.stop();
  await project.build();
  expect(project.assignment()).toContain(
    "The project is for Web app (web-app), desktop 1280x800, phone 390x844 and has no approved design for it. The design in .builder/ is not for it.",
  );
  expect(project.assignment()).not.toContain("the approved design");
});
