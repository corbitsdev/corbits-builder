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
    ({ runId } = run(), { end } = last) =>
    async (files: Files) => {
      for (const [path, text] of Object.entries(files)) {
        const at = join(session.workspaceOf(session.run(runId)), "out", path);
        await mkdir(dirname(at), { recursive: true });
        await writeFile(at, text);
      }
      end("completed");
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

  return {
    values: () => project.data.values,
    runs: () => project.data.runs.length,
    /** What the last agent started was told: its own prompt, then its assignment. */
    told: () => `${last.prompt}\n\n${run().assignment}`,
    assignment: () => need(run().assignment),
    input: (path: string) =>
      Bun.file(join(session.workspaceOf(run()), ".inputs", path)).text(),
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
    served: async () => {
      const response = await router.handle(
        new Request("http://localhost/artifacts"),
      );
      const { artifacts } = (await need(response).json()) as {
        artifacts: ArtifactListItem[];
      };
      return artifacts.find(({ kind }) => kind === "design_option")?.files
        ?.formFactors;
    },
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

test("an iPhone app is designed, recorded and built as a phone app, never as a web page", async () => {
  const project = await open("proj-phone");
  await project.mockup([PHONE]);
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

  await project.designed({ ...SHARED, ...screens("phone-app-ios") });
  expect(await project.served()).toEqual([PHONE_HELD]);

  await project.approve();
  const map = await project.map(
    'Phone app, iOS (phone-app-ios), phone 390x844: approved in design "Workbench" v1',
  );
  expect(map).toContain("Not a web page: Phone app, iOS.");
  await project.build();
  expect(project.assignment()).toContain(
    'Phone app, iOS (phone-app-ios), phone 390x844, in design "Workbench" version 1: .builder/form-factors/phone-app-ios/index.html',
  );
  expect(project.assignment()).toContain(
    'Not a web page: "Phone app, iOS". The mockup is HTML only to show the screens. The web-app starter makes a web page, and no starter is required',
  );
});

test("one designer makes a phone app and a watch app, and one approval covers both", async () => {
  const project = await open("proj-both");
  await project.mockup([PHONE, WATCH]);
  expect(project.runs()).toBe(1);
  expect(project.told()).toContain("out/form-factors/phone-app-ios/");
  expect(project.told()).toContain("out/form-factors/watch-app/");
  await project.designed({
    ...SHARED,
    ...screens("phone-app-ios"),
    ...screens("watch-app"),
  });
  expect(await project.served()).toEqual([PHONE_HELD, WATCH_HELD]);

  await project.approve();
  await project.build();
  expect(project.assignment()).toContain(
    ".builder/form-factors/phone-app-ios/",
  );
  expect(project.assignment()).toContain(
    'Watch app (watch-app), watch 198x242, in design "Workbench" version 1: .builder/form-factors/watch-app/',
  );
});

test("a web app alone is designed as a project with nothing saved is, and its coder is told one line more", async () => {
  const paths = [];
  for (const formFactors of [undefined, [WEB]]) {
    const project = await open("proj-web");
    await project.mockup(formFactors);
    const designer = project.told();
    await project.designed(WEB_PAGE);
    const files = await project.files();
    const served = await project.served();
    await project.approve();
    await project.build();
    paths.push({ designer, files, served, coder: project.assignment() });
    await need(cleanups.pop())();
  }
  const plain = need(paths[0]);
  const web = need(paths[1]);
  expect(plain.designer).toContain(WEB_RULE);
  expect(plain.designer).not.toMatch(/form.factor/i);
  expect(plain.coder).not.toMatch(/form.factor/i);
  const line =
    '\n  - Web app (web-app), desktop 1280x800, phone 390x844, in design "Workbench" version 1: .builder/index.html is the mockup of its screens.';
  expect(web.coder).toContain(line);
  expect({ ...web, coder: web.coder.replace(line, "") }).toEqual(plain);
});

test("a design approved before form factors stays approved once web-app is saved, for a build and a change", async () => {
  const project = await open("proj-existing");
  await project.mockup();
  const page = (look: string) => `<link rel="stylesheet" href="${look}">`;
  await project.designed({ ...WEB_PAGE, "index.html": page("./tokens.css") });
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
  await project.mockup([WEB, WATCH]);
  await project.designed(screens("watch-app"));
  expect((await project.files())["form-factors/web-app/index.html"]).toBe(
    page("../../tokens.css"),
  );
});

test("a kind of screen Builder lacks is refused with how to write it, then used as written", async () => {
  const project = await open("proj-custom");
  const refused = await project.mockup(["menu-bar-panel"]);
  expect(refused).toContain("menu-bar-panel is not a form factor.");
  expect(refused).toContain("# Write a form factor");
  expect(project.runs()).toBe(0);
  const panel = {
    is: "menu-bar-panel",
    label: "Menu bar panel",
    rules: "# Menu bar panel\n\n- One column.",
    sizes: [{ name: "panel", width: 360, height: 20 }],
  };
  expect(await project.mockup([panel])).toContain("must be at least 64");
  expect(project.values()).toEqual({});

  panel.sizes = [{ name: "panel", width: 360, height: 480 }];
  const pro = {
    is: "iphone-17-pro",
    platform: "ios",
    basedOn: "phone-app",
    label: "iPhone 17 Pro",
    sizes: [{ name: "pro", width: 402, height: 874 }],
  };
  await project.mockup([panel, pro]);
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
  await project.approve();
  await project.mockup(["menu-bar-panel", "iphone-17-pro-ios"]);
  expect(project.told()).toContain("panel 360x480");
  await project.stop();
  // A size added later is for the next version. The approved one keeps those it was made at.
  panel.sizes.push({ name: "wide", width: 500, height: 480 });
  await project.mockup([panel, "iphone-17-pro-ios"]);
  await project.designed({});
  await project.build();
  expect(project.assignment()).toContain(
    'panel 360x480, in design "Workbench" version 1:',
  );
});

test("a phone app is built while the watch app waits for its design, and the pass that makes the watch may change the phone", async () => {
  const project = await open("proj-add");
  await project.mockup([PHONE, WATCH]);
  // The designer copies both starting pages and makes the phone's screens alone.
  const watch = "form-factors/watch-app/index.html";
  const partial = await project.designed({
    ...SHARED,
    ...screens("phone-app-ios"),
    [watch]: await project.input(`start/${watch}`),
  });
  expect(partial).toContain("Watch app (watch-app): not designed yet.");
  expect(await project.served()).toEqual([PHONE_HELD]);
  await project.approve();

  await project.mockup();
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
      "Do not build what the project is also for but has no approved design yet: Watch app (watch-app), watch 198x242. Build only",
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
  expect(await project.mockup([PHONE])).toContain(
    "The project is no longer for Watch app: if that was not meant, call again",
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
  // Back to a web page alone: until one is approved, the design's root page is only an overview.
  await project.mockup([WEB]);
  await project.stop();
  await project.build();
  expect(project.assignment()).toContain(
    "The project is for Web app (web-app), desktop 1280x800, phone 390x844 and has no approved design for it.",
  );
  expect(project.assignment()).not.toContain(".builder/index.html");
});
