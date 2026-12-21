import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import type { Model } from "@corbits-builder/ai";
import * as targetModule from "@corbits-builder/isolation/target";
import type { Target, TargetOptions } from "@corbits-builder/isolation/target";
import * as targetsModule from "@corbits-builder/isolation/targets";
import * as authModule from "../auth/auth.ts";
import * as localSession from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import {
  BOOKKEEPING_DIRECTORIES,
  BOOKKEEPING_MARK,
} from "@corbits-builder/schemas/app-files";
import { acceptsAppFolder, projectRoot } from "./app-folder.ts";
import { hydrateAppFolder, seed } from "./inputs.ts";
import * as loginModule from "./login-environment.ts";
import { readLoginEnvironment } from "./login-environment.ts";
import { makeStubTarget } from "./session-mbt-harness.ts";
import { Projects } from "./projects.ts";
import { saveCommand } from "./session-files.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { spawn } from "./agents.ts";
import { isAppWorkflow, Session } from "./session.ts";

const TEST_MODEL: Model = {
  provider: "openrouter",
  model: "test-model",
  baseURL: "http://127.0.0.1:1",
  key: "test-key",
};

const TEST_ACCESS = {
  hasCredential: async () => true,
  credential: async () => undefined,
  workStanding: async () => ({ admitted: true as const }),
  pluginSettings: () => ({}),
  preferences: () => ({}),
};

const SETTINGS = {
  profileFor: () => "test",
  modelFor: async () => TEST_MODEL,
  pluginAccess: () => TEST_ACCESS,
  pluginSettings: () => ({}),
};

const APP_WORKFLOW =
  [...CATALOG.packages.keys()].find((workflow) => isAppWorkflow(workflow)) ??
  "";

describe("acceptsAppFolder", () => {
  test.each([
    ["darwin", "seatbelt", true, true],
    ["darwin", "seatbelt", false, false],
    ["darwin", "docker", true, false],
    ["darwin", "apple-container", true, false],
    ["linux", "seatbelt", true, false],
    ["linux", "docker", true, false],
  ])(
    "on %s with %s isolation, single user %p: %p",
    (platform, isolation, singleUser, accepted) => {
      expect(acceptsAppFolder({ platform, isolation, singleUser })).toBe(
        accepted,
      );
    },
  );
});

describe("a folder of the person's, before the coder's first run", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "builder-own-folder-"));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  test.each([
    ["nothing", [], false],
    [
      "only git's, Finder's and Builder's own",
      [
        ".git/HEAD",
        ".gitignore",
        ".DS_Store",
        ".scratch/a.png",
        ".scratch/.gitignore",
        ".inputs/x.md",
        ".inputs/.gitignore",
      ],
      false,
    ],
    ["a secret the app listing leaves out", [".env"], true],
    ["a file named like Builder's folder", [".scratch"], true],
    [
      "a folder named like Builder's, without its mark",
      [".scratch/a.png"],
      true,
    ],
    ["the person's code", ["src/main.swift"], true],
  ])("holding %s holds an app: %p", async (_label, paths, holds) => {
    for (const path of paths) {
      await mkdir(join(folder, path, ".."), { recursive: true });
      await writeFile(
        join(folder, path),
        path.endsWith("/.gitignore") ? BOOKKEEPING_MARK : "x",
      );
    }
    const project = {
      artifact: () => {
        throw new Error("a person's folder is never restored into");
      },
    } as never;
    expect(await hydrateAppFolder(project, folder, false)).toBe(holds);
  });
});

describe("a project whose folder is gone", () => {
  let dataDirectory: string;
  let folder: string;
  let forwarder: Forwarder;
  const spies: { mockRestore(): void }[] = [];
  const platform = process.platform;

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), "builder-folder-data-"));
    folder = await realpath(
      await mkdtemp(join(tmpdir(), "builder-folder-own-")),
    );
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    Object.defineProperty(process, "platform", { value: "darwin" });
    spies.push(
      spyOn(localSession, "isSingleUserMode").mockReturnValue(true),
      spyOn(Session.prototype, "sandbox").mockResolvedValue({
        target: makeStubTarget(),
        close: async () => {},
      }),
      spyOn(aiModule, "createModelInference").mockImplementation(() => ({
        complete: async () => ({
          ok: true as const,
          output: {
            turn: {
              role: "assistant" as const,
              at: new Date().toISOString(),
              content: [{ type: "text" as const, text: "Noted." }],
            },
            stopReason: "end" as const,
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        }),
      })),
      spyOn(authModule, "personOf").mockReturnValue({
        id: "u1",
        name: "U",
        email: "u@e",
      }),
      spyOn(authModule, "mayChange").mockReturnValue(true),
      spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
    );
  });

  afterEach(async () => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    Object.defineProperty(process, "platform", { value: platform });
    forwarder.stop();
    await rm(dataDirectory, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
    await rm(`${folder}-away`, { recursive: true, force: true });
  });

  test("reads what it saved, opens read-only without making the folder, and leaves it on delete", async () => {
    await migrate();
    const store = await Store.open();
    store.save = async () => {};
    const record: ProjectRecord = {
      projectId: "proj-folder",
      tenantId: "ws-folder",
      title: "Folder",
      status: "active",
      shippedAt: null,
      profile: "test",
      appFolder: { path: folder },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    store.state.projects.push(record);
    const projects = new Projects(
      store,
      SETTINGS as never,
      dataDirectory,
      forwarder,
    );
    const router = new Router(store);
    projects.mount(router);
    const opened: Session[] = [];
    const open = Session.open.bind(Session);
    spies.push(
      spyOn(Session, "open").mockImplementation(async (id, options) => {
        const session = await open(id, options);
        opened.push(session);
        return session;
      }),
    );
    const call = (path: string, init?: { method: string; body?: object }) =>
      router.fetch(
        new Request(
          `http://localhost/api/tenants/ws-folder/projects/proj-folder${path}`,
          init
            ? {
                method: init.method,
                ...(init.body ? { body: JSON.stringify(init.body) } : {}),
              }
            : undefined,
        ),
      );
    try {
      await writeFile(join(folder, "index.html"), "<p>Hi</p>");
      await writeFile(join(folder, "ACCEPTANCE.md"), "# Works\n");
      expect(
        (await call("/messages", { method: "POST", body: { content: "Hi" } }))
          .status,
      ).toBe(202);
      const coreRun = await projects.core().findProjectRun("proj-folder");
      if (coreRun) await projects.core().waitIdle(coreRun);
      expect((await call("/app/snapshot", { method: "POST" })).status).toBe(
        200,
      );

      await rename(folder, `${folder}-away`);
      const versions = await call("/app/versions");
      expect(versions.status).toBe(200);
      expect(await versions.json()).toMatchObject({
        versions: [{ version: 1 }],
        snapshot: { ready: false, code: "coder_run_not_found" },
      });
      const acceptance = await call("/acceptance");
      expect(acceptance.status).toBe(200);
      expect(await acceptance.json()).toEqual({ markdown: "# Works\n" });
      expect((await call("/manual")).status).toBe(200);

      const snapshot = await call("/app/snapshot", { method: "POST" });
      expect(snapshot.status).toBe(409);
      expect(await snapshot.json()).toMatchObject({
        code: "app_folder_unavailable",
      });
      expect(opened.map((session) => session.isClosed)).toEqual([true]);

      expect((await call("/plan")).status).toBe(200);
      const refused = await call("/messages", {
        method: "POST",
        body: { content: "Still there?" },
      });
      expect(refused.status).toBe(409);
      expect(opened).toHaveLength(1);
      expect(existsSync(folder)).toBe(false);

      await rename(`${folder}-away`, folder);
      await rm(join(folder, "index.html"));
      await rm(join(folder, "ACCEPTANCE.md"));
      expect(
        (await call("/messages", { method: "POST", body: { content: "Back" } }))
          .status,
      ).toBe(202);
      expect(opened.at(-1)?.isClosed).toBe(false);
      expect((await readdir(folder)).sort()).toEqual(
        [...BOOKKEEPING_DIRECTORIES].sort(),
      );

      expect((await call("", { method: "DELETE" })).status).toBe(200);
      expect(existsSync(projectRoot(dataDirectory, "proj-folder"))).toBe(false);
      expect(existsSync(folder)).toBe(true);
    } finally {
      await projects.stop();
    }
  });
});

describe("the targets of a project", () => {
  let dataDirectory: string;
  let folder: string;
  let forwarder: Forwarder;
  let made: TargetOptions[];
  const spies: { mockRestore(): void }[] = [];
  const sessions: Session[] = [];
  const person = { HOME: "/Users/person", PATH: "/usr/bin" };

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), "builder-reach-data-"));
    folder = await realpath(await mkdtemp(join(tmpdir(), "builder-reach-")));
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    made = [];
    spies.push(
      spyOn(targetsModule, "resolveTargetFactory").mockReturnValue(
        async (options) => {
          made.push(options);
          return makeStubTarget();
        },
      ),
      spyOn(loginModule, "loginEnvironment").mockResolvedValue(person),
    );
  });

  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.close();
    for (const spy of spies.splice(0)) spy.mockRestore();
    forwarder.stop();
    await rm(dataDirectory, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  });

  const openIn = async (
    isolation: "sandbox" | "none" | undefined,
  ): Promise<Session> => {
    const session = await Session.open("proj-reach", {
      dataDirectory,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: "ws-reach",
      forwarder,
      coreDbPath: ":memory:",
      ...(isolation
        ? { appFolder: { path: () => folder, isolation: () => isolation } }
        : {}),
    });
    sessions.push(session);
    return session;
  };

  const targetOf = async (
    session: Session,
    app: "works in" | "reads" | "neither",
    offline = false,
  ): Promise<TargetOptions | undefined> => {
    const { close } = await session.sandbox(
      join(dataDirectory, "runs", "r"),
      [],
      app === "works in" ? session.appFolder : undefined,
      {
        ...(app === "reads" ? { readable: [session.appFolder] } : {}),
        ...(offline ? { network: "none" as const } : {}),
      },
    );
    await close();
    return made.at(-1);
  };

  test.each([
    ["a folder of the person's", "sandbox", true],
    ["a folder Builder owns", undefined, false],
  ] as const)(
    "in %s, .git is read-only wherever the app is reached",
    async (_label, isolation, inPlace) => {
      const session = await openIn(isolation);
      const git = join(session.appFolder, ".git");
      const coordinator = made.at(-1)?.readable ?? [];
      expect(coordinator.includes(git)).toBe(inPlace);
      expect(coordinator).toContain(session.appFolder);
      for (const app of ["works in", "reads"] as const)
        expect(
          (await targetOf(session, app))?.readable?.includes(git) ?? false,
        ).toBe(inPlace);
      expect(
        (await targetOf(session, "neither"))?.readable ?? [],
      ).not.toContain(git);
    },
  );

  const MODES = [undefined, "sandbox", "none"] as const;
  const REACHES = ["works in", "reads", "neither"] as const;
  test.each(
    MODES.flatMap((mode) =>
      REACHES.flatMap((app) =>
        [false, true].map(
          (offline) => [mode ?? "no folder", app, offline] as const,
        ),
      ),
    ),
  )(
    "a project with %s: a target that %s the app, offline %p",
    async (mode, app, offline) => {
      const session = await openIn(mode === "no folder" ? undefined : mode);
      const options = await targetOf(session, app, offline);
      const unsandboxed = mode === "none" && app === "works in" && !offline;
      expect({
        isolation: options?.isolation ?? "sandbox",
        loginEnvironment: options?.loginEnvironment,
        cacheDir: options?.cacheDir !== undefined,
      }).toEqual(
        unsandboxed
          ? { isolation: "none", loginEnvironment: person, cacheDir: false }
          : {
              isolation: "sandbox",
              loginEnvironment: undefined,
              cacheDir: true,
            },
      );
    },
  );

  test.each(["sandbox", "none"] as const)(
    "the preview of a %s folder project reads its .git and stays sandboxed",
    async (isolation) => {
      const session = await openIn(isolation);
      await writeFile(join(folder, "index.html"), "<p>Hi</p>");
      await session.project.record({
        type: "values.saved",
        values: { "stack.run": { command: "true", port: "PORT" } },
      });
      const previewed: TargetOptions[] = [];
      spies.push(
        spyOn(targetModule, "createTarget").mockImplementation(
          async (options) => {
            previewed.push(options);
            throw new Error("no preview here");
          },
        ),
      );
      await rejects(session.preview.keepAlive(), /no preview here/);
      expect(
        previewed.map(({ readable, isolation, loginEnvironment }) => ({
          readable,
          isolation,
          loginEnvironment,
        })),
      ).toEqual([
        {
          readable: [join(folder, ".git")],
          isolation: undefined,
          loginEnvironment: undefined,
        },
      ]);
    },
  );
});

describe("a folder project's sandbox mode", () => {
  let dataDirectory: string;
  let folder: string;
  let forwarder: Forwarder;
  let projects: Projects;
  let session: Session;
  let made: TargetOptions[];
  let makeTarget: (options: TargetOptions) => Promise<Target>;
  let switchTo: (isolation: "sandbox" | "none") => Promise<void>;
  const spies: { mockRestore(): void }[] = [];
  const platform = process.platform;

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), "builder-mode-data-"));
    folder = await realpath(await mkdtemp(join(tmpdir(), "builder-mode-")));
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    made = [];
    makeTarget = async () => makeStubTarget();
    Object.defineProperty(process, "platform", { value: "darwin" });
    let opened: Session | undefined;
    const open = Session.open.bind(Session);
    spies.push(
      spyOn(localSession, "isSingleUserMode").mockReturnValue(true),
      spyOn(targetsModule, "resolveTargetFactory").mockReturnValue(
        async (options) => {
          made.push(options);
          return makeTarget(options);
        },
      ),
      spyOn(loginModule, "loginEnvironment").mockResolvedValue({
        HOME: "/Users/person",
        PATH: "/usr/bin",
      }),
      // Every agent works until it is stopped.
      spyOn(aiModule, "createModelInference").mockImplementation(() => ({
        complete: (_input, _context, signal) =>
          new Promise((resolve) => {
            const stopped = () =>
              resolve({
                ok: false,
                error: {
                  code: "aborted",
                  message: "Stopped",
                  retryable: false,
                },
              });
            if (signal?.aborted) stopped();
            else signal?.addEventListener("abort", stopped, { once: true });
          }),
      })),
      spyOn(authModule, "personOf").mockReturnValue({
        id: "u1",
        name: "U",
        email: "u@e",
      }),
      spyOn(authModule, "mayChange").mockReturnValue(true),
      spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
      spyOn(Session, "open").mockImplementation(async (id, options) => {
        opened = await open(id, options);
        return opened;
      }),
    );
    await migrate();
    const store = await Store.open();
    store.save = async () => {};
    store.state.projects = [
      {
        projectId: "proj-mode",
        tenantId: "ws-mode",
        title: "Mode",
        status: "active",
        shippedAt: null,
        profile: "test",
        appFolder: { path: folder },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    projects = new Projects(store, SETTINGS as never, dataDirectory, forwarder);
    const router = new Router(store);
    projects.mount(router);
    const base = "http://localhost/api/tenants/ws-mode/projects/proj-mode";
    switchTo = async (isolation) => {
      const response = await router.fetch(
        new Request(`${base}/mutations`, {
          method: "POST",
          body: JSON.stringify({
            mutationId: crypto.randomUUID(),
            command: "set_isolation",
            payload: { isolation },
          }),
        }),
      );
      expect(response.status).toBe(200);
    };
    await router.fetch(new Request(`${base}/plan`));
    if (!opened) throw new Error("no session opened");
    session = opened;
  });

  afterEach(async () => {
    await projects.stop();
    for (const spy of spies.splice(0)) spy.mockRestore();
    Object.defineProperty(process, "platform", { value: platform });
    forwarder.stop();
    await rm(dataDirectory, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  });

  test("is sandboxed until the person switches it, which reaches the next target made", async () => {
    const mode = async () => {
      const { close } = await session.sandbox(
        join(dataDirectory, "runs", "r"),
        [],
        session.appFolder,
      );
      await close();
      return made.at(-1)?.isolation ?? "sandbox";
    };
    const modes = [await mode()];
    for (const isolation of ["none", "sandbox", "none"] as const) {
      await switchTo(isolation);
      modes.push(await mode());
    }
    expect(modes).toEqual(["sandbox", "none", "sandbox", "none"]);
  });

  const start = (workflow: string) =>
    spawn(session, {
      workflow,
      context: {
        plugin: workflow,
        action: "work",
        values: "",
        step: undefined,
        minutes: 5,
        kind: undefined,
      },
      assignment: () => "Work.",
    });
  const coderRun = () =>
    session.project.data.runs.find(({ workflow }) => workflow === APP_WORKFLOW);

  test("switching to Sandboxed stops a running coder and leaves the other agents", async () => {
    await switchTo("none");
    const other = await start("agent");
    const coder = await start(APP_WORKFLOW);
    expect(made.at(-1)?.isolation).toBe("none");
    await switchTo("sandbox");
    expect(session.run(coder.runId).status).toBe("cancelled");
    expect(session.live.has(coder.runId)).toBe(false);
    expect(session.run(other.runId).status).toBe("running");
  });

  test("switching to Sandboxed stops a coder whose target is still being made", async () => {
    await switchTo("none");
    const reached = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    makeTarget = async () => {
      reached.resolve();
      await goOn.promise;
      return makeStubTarget();
    };
    const starting = Promise.allSettled([start(APP_WORKFLOW)]);
    await reached.promise;
    // The target is ready the moment the switch lands, before the run's stop is recorded.
    const stop = session.stopAppWriter.bind(session);
    spies.push(
      spyOn(session, "stopAppWriter").mockImplementation(() => {
        const stopping = stop();
        goOn.resolve();
        return stopping;
      }),
    );
    await switchTo("sandbox");
    expect(await starting).toMatchObject([{ status: "rejected" }]);
    expect(coderRun()?.status).toBe("cancelled");
    expect(session.live.size).toBe(0);
  });

  test("switching to Sandboxed ends a starter's setup, and its coder then works sandboxed", async () => {
    const [starter = ""] = CATALOG.appStarters.keys();
    await session.project.record({
      type: "values.saved",
      values: { "stack.starter": starter },
    });
    await switchTo("none");
    const reached = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();
    makeTarget = async () => ({
      ...makeStubTarget(),
      exec: async (_command, options) => {
        options?.signal?.addEventListener("abort", () => ended.resolve());
        reached.resolve();
        await ended.promise;
        return { code: 143, output: "", timedOut: false };
      },
    });
    const starting = start(APP_WORKFLOW);
    await reached.promise;
    expect(made.at(-1)?.isolation).toBe("none");
    await switchTo("sandbox");
    await starting;
    expect(made.at(-1)?.isolation).toBeUndefined();
    expect(coderRun()?.status).toBe("running");
    expect(coderRun()?.assignment).toContain(
      "was stopped before it finished because the person turned the sandbox on",
    );
  });
});

describe("the person's login environment", () => {
  let root: string;
  let home: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "builder-login-")));
    home = join(root, "home");
    await mkdir(home);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const shellScript = async (body: string) => {
    const path = join(root, "shell");
    await writeFile(path, `#!/bin/sh\n${body}\n`);
    await chmod(path, 0o755);
    return path;
  };

  const RC = [
    "echo 'Welcome back!'",
    "echo 'PATH=/printed/by/rc'",
    "export PATH=/login/bin:$PATH",
    "export LANG=fr_FR.UTF-8",
  ].join("\n");
  const SHELLS = [
    ["bash", ".bash_profile"],
    ["zsh", ".zshrc"],
  ].filter(([name]) => Bun.which(name ?? "") !== null);

  test.each(SHELLS)(
    "%s keeps what its rc files export, whatever they print",
    async (name, rc) => {
      await writeFile(join(home, rc ?? ""), RC);
      const found = await readLoginEnvironment({
        shell: Bun.which(name ?? "") ?? "",
        home,
        username: "person",
      });
      expect(found.PATH.split(":")[0]).toBe("/login/bin");
      expect(found).toMatchObject({
        HOME: home,
        USER: "person",
        LOGNAME: "person",
        LANG: "fr_FR.UTF-8",
      });
    },
  );

  test.each([
    ["hangs", "sleep 30"],
    ["refuses -ilc", "exit 1"],
  ])(
    "a shell that %s leaves every variable to its fallback",
    async (_label, body) => {
      const startedAt = Date.now();
      expect(
        await readLoginEnvironment({
          shell: await shellScript(body),
          home,
          username: "person",
          timeoutMs: 200,
        }),
      ).toEqual({
        HOME: home,
        PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        USER: "person",
        LOGNAME: "person",
        LANG: "en_US.UTF-8",
      });
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    },
  );

  const LOGIN = {
    HOME: "/login/home",
    PATH: "/login/bin",
    USER: "login",
    LOGNAME: "login",
    LANG: "fr_FR.UTF-8",
  };
  test.each([
    ["HOME", undefined],
    ["PATH", "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"],
    ["USER", "person"],
    ["LOGNAME", "person"],
    ["LANG", "en_US.UTF-8"],
  ] as const)(
    "without %s from the shell, only that one falls back",
    async (missing, fallback) => {
      const exports = Object.entries(LOGIN)
        .map(([name, value]) => `export ${name}=${value}`)
        .join("\n");
      const shell = await shellScript(
        `${exports}\nunset ${missing}\nexec /bin/sh -c "$2"`,
      );
      expect(
        await readLoginEnvironment({ shell, home, username: "person" }),
      ).toEqual({ ...LOGIN, [missing]: fallback ?? home });
    },
  );

  test("an unknown username is never given as the person's", async () => {
    const shell = await shellScript('unset USER LOGNAME\nexec /bin/sh -c "$2"');
    const found = await readLoginEnvironment({
      shell,
      home,
      username: "unknown",
    });
    expect(Object.keys(found).sort()).toEqual(["HOME", "LANG", "PATH"]);
  });
});

describe("Builder's bookkeeping in a folder of the person's", () => {
  let dataDirectory: string;
  let folder: string;
  let elsewhere: string;
  let forwarder: Forwarder;
  const spies: { mockRestore(): void }[] = [];

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), "builder-marks-data-"));
    folder = await realpath(await mkdtemp(join(tmpdir(), "builder-marks-")));
    elsewhere = await realpath(
      await mkdtemp(join(tmpdir(), "builder-marks-elsewhere-")),
    );
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    spies.push(
      spyOn(Session.prototype, "sandbox").mockResolvedValue({
        target: makeStubTarget(),
        close: async () => {},
      }),
    );
  });

  afterEach(async () => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    forwarder.stop();
    for (const path of [dataDirectory, folder, elsewhere])
      await rm(path, { recursive: true, force: true });
  });

  const git = (...args: string[]) => {
    const run = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=Person",
        "-c",
        "user.email=person@example.com",
        ...args,
      ],
      { cwd: folder },
    );
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString();
  };

  test("stays out of git status once saved, and is never written through a link", async () => {
    await migrate();
    git("init", "-q");
    await writeFile(join(folder, "index.html"), "<p>Hi</p>");
    git("add", "-A");
    git("commit", "-qm", "Start");
    const session = await Session.open("proj-marks", {
      dataDirectory,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: "ws-marks",
      forwarder,
      coreDbPath: ":memory:",
      appFolder: { path: () => folder, isolation: () => "sandbox" },
    });
    try {
      await session.project.file({
        kind: "problem_brief",
        title: "Brief",
        content: "# Brief",
      });
      await seed(session, folder, false, undefined, null, true);
      expect(await readdir(join(folder, ".inputs"))).toContain("brief.md");
      await rm(join(folder, ".scratch"), { recursive: true });
      await mkdir(join(folder, ".scratch"));
      await writeFile(join(folder, ".scratch", "shot.png"), "png");
      await mkdir(join(folder, "out"));
      await writeFile(join(folder, "out", "values.json"), "{}");
      const cwd = session.coordinatorWorkspace;
      await mkdir(cwd, { recursive: true });
      await symlink(folder, join(cwd, "app"));
      const save = () =>
        saveCommand(
          session,
          {
            operation: "save",
            path: join(cwd, "app"),
            values: join(cwd, "app", "out", "values.json"),
          },
          cwd,
        );

      expect((await save()).isError).toBeUndefined();
      expect(git("status", "--porcelain")).toBe("");

      await rm(join(folder, ".scratch"), { recursive: true });
      await symlink(elsewhere, join(folder, ".scratch"));
      const refused = await save();
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain(join(folder, ".scratch"));
      expect(await readdir(elsewhere)).toEqual([]);
    } finally {
      await session.close();
    }
  });
});

describe("the app a folder project hands over", () => {
  let dataDirectory: string;
  let folder: string;
  let forwarder: Forwarder;
  let projects: Projects | undefined;
  const spies: { mockRestore(): void }[] = [];
  const platform = process.platform;

  beforeEach(async () => {
    dataDirectory = await mkdtemp(join(tmpdir(), "builder-handover-data-"));
    folder = await realpath(await mkdtemp(join(tmpdir(), "builder-handover-")));
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    Object.defineProperty(process, "platform", { value: "darwin" });
    spies.push(
      spyOn(localSession, "isSingleUserMode").mockReturnValue(true),
      spyOn(Session.prototype, "sandbox").mockResolvedValue({
        target: makeStubTarget(),
        close: async () => {},
      }),
      spyOn(aiModule, "createModelInference").mockImplementation(() => ({
        complete: async () => ({
          ok: true as const,
          output: {
            turn: {
              role: "assistant" as const,
              at: new Date().toISOString(),
              content: [{ type: "text" as const, text: "Noted." }],
            },
            stopReason: "end" as const,
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        }),
      })),
      spyOn(authModule, "personOf").mockReturnValue({
        id: "u1",
        name: "U",
        email: "u@e",
      }),
      spyOn(authModule, "mayChange").mockReturnValue(true),
      spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
    );
  });

  afterEach(async () => {
    await projects?.stop();
    projects = undefined;
    for (const spy of spies.splice(0)) spy.mockRestore();
    Object.defineProperty(process, "platform", { value: platform });
    forwarder.stop();
    await rm(dataDirectory, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  });

  /** A folder project behind its routes, and the session they open. */
  const folderProject = async () => {
    await migrate();
    const store = await Store.open();
    store.save = async () => {};
    store.state.projects.push({
      projectId: "proj-handover",
      tenantId: "ws-handover",
      title: "Handover",
      status: "active",
      shippedAt: null,
      profile: "test",
      appFolder: { path: folder },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    projects = new Projects(store, SETTINGS as never, dataDirectory, forwarder);
    const router = new Router(store);
    projects.mount(router);
    const snapshot = async () => {
      const response = await router.fetch(
        new Request(
          "http://localhost/api/tenants/ws-handover/projects/proj-handover/app/snapshot",
          { method: "POST" },
        ),
      );
      return {
        status: response.status,
        body: (await response.json()) as object,
      };
    };
    return { snapshot };
  };

  const openedSession = () => {
    const opened: Session[] = [];
    const open = Session.open.bind(Session);
    spies.push(
      spyOn(Session, "open").mockImplementation(async (id, options) => {
        const session = await open(id, options);
        opened.push(session);
        return session;
      }),
    );
    return () => {
      const session = opened.at(-1);
      if (!session) throw new Error("no session opened");
      return session;
    };
  };

  const startAgent = (session: Session) =>
    spawn(session, {
      workflow: "agent",
      context: {
        plugin: "builder",
        action: "agent",
        values: "",
        step: undefined,
        minutes: 5,
        kind: undefined,
      },
      assignment: () => "Read the app.",
    });

  const coder = (session: Session) => ({
    start: (runId: string) =>
      session.project.record({
        type: "run.started",
        run: {
          runId,
          plugin: APP_WORKFLOW,
          action: "change",
          workflow: APP_WORKFLOW,
          role: "coder",
        },
      }),
    pause: (runId: string) =>
      session.project.record({ type: "run.paused", runId, reason: "time" }),
    resume: (runId: string) =>
      session.project.record({ type: "run.continued", runId, minutes: 5 }),
    end: (runId: string, status: "completed" | "failed" | "cancelled") =>
      session.project.record({ type: "run.ended", runId, status }),
  });

  const saveByHand = async (session: Session) => {
    const cwd = session.coordinatorWorkspace;
    await mkdir(cwd, { recursive: true });
    await symlink(folder, join(cwd, "app"));
    const saved = await saveCommand(
      session,
      { operation: "save", path: join(cwd, "app") },
      cwd,
    );
    expect(saved.isError).toBeUndefined();
  };

  // A later stretch of work must read as later.
  const tick = () => Bun.sleep(5);

  const STATES: readonly (readonly [
    string,
    "current" | "held",
    (session: Session) => Promise<unknown>,
  ])[] = [
    ["none", "current", async () => {}],
    [
      "starting, its starter still setting up",
      "held",
      async (session) => session.acquireAppWriter("agent-starting", "start"),
    ],
    ["running", "held", (session) => coder(session).start("agent-a")],
    [
      "paused",
      "held",
      async (session) => {
        await coder(session).start("agent-a");
        await coder(session).pause("agent-a");
      },
    ],
    ...(["failed", "cancelled"] as const).map(
      (status) =>
        [
          status,
          "held",
          async (session: Session) => {
            await coder(session).start("agent-a");
            await coder(session).end("agent-a", status);
          },
        ] as const,
    ),
    [
      "failed, then saved by the coordinator with a change",
      "current",
      async (session) => {
        await coder(session).start("agent-a");
        await coder(session).end("agent-a", "failed");
        await writeFile(join(folder, "index.html"), "<p>fixed</p>");
        await saveByHand(session);
      },
    ],
    [
      "failed, then saved by the coordinator without a change",
      "current",
      async (session) => {
        await coder(session).start("agent-a");
        await coder(session).end("agent-a", "failed");
        await saveByHand(session);
      },
    ],
    [
      "completed",
      "current",
      async (session) => {
        await coder(session).start("agent-a");
        await coder(session).end("agent-a", "completed");
      },
    ],
    [
      "A paused, B completed, then A continued and failed",
      "held",
      async (session) => {
        const runs = coder(session);
        await runs.start("agent-a");
        await runs.pause("agent-a");
        await tick();
        await runs.start("agent-b");
        await runs.end("agent-b", "completed");
        await tick();
        await runs.resume("agent-a");
        await runs.end("agent-a", "failed");
      },
    ],
  ];

  test.each(STATES)(
    "with the coder %s, the folder's edit is handed over as %s",
    async (_label, expected, reach) => {
      await writeFile(join(folder, "index.html"), "<p>saved</p>");
      const session = openedSession();
      const { snapshot } = await folderProject();
      expect((await snapshot()).status).toBe(200);
      await reach(session());
      await writeFile(join(folder, "index.html"), "<p>edited</p>");
      await startAgent(session());
      const answer = await snapshot();
      expect(answer.status).toBe(200);
      expect("held" in answer.body).toBe(expected === "held");
      const app = session().project.artifact("app");
      const latest = app && (await session().project.content(app));
      expect(latest?.content.includes("edited")).toBe(expected === "current");
    },
  );

  test("an empty folder hands over nothing and holds no agent back", async () => {
    const session = openedSession();
    const { snapshot } = await folderProject();
    expect((await snapshot()).status).toBe(404);
    await startAgent(session());
    const answer = await snapshot();
    expect(answer).toMatchObject({
      status: 404,
      body: { code: "coder_run_not_found" },
    });
    expect(session().project.artifact("app")).toBeUndefined();
  });
});

describe("making a project in a folder", () => {
  let root: string;
  let defaultIsolation: "sandbox" | "none";
  let dataDirectory: string;
  let forwarder: Forwarder;
  let store: Store;
  let projects: Projects | undefined;
  let router: Router;
  const spies: { mockRestore(): void }[] = [];
  const platform = process.platform;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "builder-admit-")));
    dataDirectory = join(root, "data");
    await mkdir(join(root, "own"), { recursive: true });
    await mkdir(join(root, "elsewhere"));
    await mkdir(dataDirectory);
    defaultIsolation = "sandbox";
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    Object.defineProperty(process, "platform", { value: "darwin" });
    spies.push(
      spyOn(localSession, "isSingleUserMode").mockReturnValue(true),
      spyOn(Session.prototype, "sandbox").mockResolvedValue({
        target: makeStubTarget(),
        close: async () => {},
      }),
      spyOn(aiModule, "createModelInference").mockImplementation(() => ({
        complete: async () => ({
          ok: false as const,
          error: { code: "unused", message: "unused", retryable: false },
        }),
      })),
      spyOn(authModule, "personOf").mockReturnValue({
        id: "u1",
        name: "U",
        email: "u@e",
      }),
      spyOn(authModule, "mayChange").mockReturnValue(true),
      spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
    );
    await migrate();
    store = await Store.open();
    store.save = async () => {};
    store.state.projects = [];
    const settings = {
      ...SETTINGS,
      appFolders: () => ({ isolation: defaultIsolation }),
    } as never;
    projects = new Projects(store, settings, dataDirectory, forwarder);
    router = new Router(store);
    projects.mount(router);
  });

  afterEach(async () => {
    await projects?.stop();
    projects = undefined;
    for (const spy of spies.splice(0)) spy.mockRestore();
    Object.defineProperty(process, "platform", { value: platform });
    forwarder.stop();
    await rm(root, { recursive: true, force: true });
  });

  let made = 0;
  const mutate = async (
    command:
      | "create_project"
      | "rename_project"
      | "set_isolation"
      | "version_project",
    payload: object,
    projectId = `proj-made-${String(++made)}`,
  ) => {
    const response = await router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${projectId}/mutations`,
        {
          method: "POST",
          body: JSON.stringify({
            mutationId: crypto.randomUUID(),
            command,
            payload,
          }),
        },
      ),
    );
    return {
      projectId,
      status: response.status,
      body: (await response.json()) as { code?: string },
    };
  };
  const create = (path: string) =>
    mutate("create_project", { title: "Folder", appFolder: { path } });
  const recordOf = (projectId: string) =>
    store.state.projects.find((record) => record.projectId === projectId);
  const workingIn = (path: string, status: "active" | "archived") =>
    store.state.projects.push({
      projectId: `proj-other-${String(++made)}`,
      tenantId: "ws-admit",
      title: "Other",
      status,
      shippedAt: null,
      profile: "test",
      appFolder: { path },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  const place = async (path: string, text: string) => {
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, text);
  };

  const REFUSED: readonly (readonly [string, string, () => Promise<string>])[] =
    [
      [
        "on a server that takes no folders",
        "unsupported_server",
        async () => {
          spies.push(
            spyOn(localSession, "isSingleUserMode").mockReturnValue(false),
          );
          return join(root, "own");
        },
      ],
      ["a path that names nothing", "missing", async () => join(root, "gone")],
      ["a relative path", "missing", async () => "own"],
      [
        "a file",
        "not_directory",
        async () => {
          await place(join(root, "file.txt"), "x");
          return join(root, "file.txt");
        },
      ],
      [
        "the root, which holds the home folder",
        "home_or_ancestor",
        async () => "/",
      ],
      [
        "a folder inside the server's data",
        "overlaps_data",
        async () => {
          await mkdir(join(dataDirectory, "inside"));
          return join(dataDirectory, "inside");
        },
      ],
      [
        "another project's folder",
        "overlaps_project",
        async () => {
          workingIn(join(root, "own"), "active");
          return join(root, "own");
        },
      ],
      [
        "an archived project's folder",
        "overlaps_project",
        async () => {
          workingIn(join(root, "own"), "archived");
          return join(root, "own");
        },
      ],
      [
        "a folder inside another project's",
        "overlaps_project",
        async () => {
          workingIn(join(root, "own"), "active");
          await mkdir(join(root, "own", "sub"));
          return join(root, "own", "sub");
        },
      ],
      [
        "a folder around another project's",
        "overlaps_project",
        async () => {
          await mkdir(join(root, "own", "sub"));
          workingIn(join(root, "own", "sub"), "active");
          return join(root, "own");
        },
      ],
      [
        "another project's folder by a different path",
        "overlaps_project",
        async () => {
          workingIn(join(root, "own"), "active");
          await symlink(root, join(root, "elsewhere", "link"));
          return join(root, "elsewhere", "link", "own");
        },
      ],
      [
        "a missing project folder named by its path",
        "overlaps_project",
        async () => {
          workingIn(join(root, "own", "gone"), "active");
          return join(root, "own");
        },
      ],
      [
        "a .scratch of the person's own",
        "not_builders",
        async () => {
          await place(join(root, "own", ".scratch", ".gitignore"), "*\n");
          await place(join(root, "own", ".scratch", "keep.txt"), "mine");
          return join(root, "own");
        },
      ],
      [
        "a .inputs that is a link",
        "not_builders",
        async () => {
          await place(join(root, "elsewhere", ".gitignore"), BOOKKEEPING_MARK);
          await symlink(join(root, "elsewhere"), join(root, "own", ".inputs"));
          return join(root, "own");
        },
      ],
    ];

  test.each(REFUSED)(
    "refuses %s as %s, and changes nothing",
    async (_label, code, arrange) => {
      const path = await arrange();
      const before = await Array.fromAsync(
        new Bun.Glob("**").scan({ cwd: root, dot: true, onlyFiles: false }),
      );
      const answer = await create(path);
      expect(answer).toMatchObject({ status: 409, body: { code } });
      expect(recordOf(answer.projectId)).toBeUndefined();
      expect(
        await Array.fromAsync(
          new Bun.Glob("**").scan({ cwd: root, dot: true, onlyFiles: false }),
        ),
      ).toEqual(before);
    },
  );

  test("takes a folder, files the app it holds, and says where it works", async () => {
    await place(join(root, "own", "index.html"), "<p>Hi</p>");
    await mkdir(join(root, "own", ".git"));
    const answer = await create(join(root, "own"));
    expect(answer.status).toBe(200);
    expect(recordOf(answer.projectId)?.appFolder).toEqual({
      path: join(root, "own"),
      isolation: "sandbox",
    });
    const view = await router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${answer.projectId}`,
      ),
    );
    expect(await view.json()).toMatchObject({
      appFolder: {
        path: join(root, "own"),
        isolation: "sandbox",
        available: true,
        git: true,
      },
    });
    const versions = await router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${answer.projectId}/app/versions`,
      ),
    );
    expect(await versions.json()).toMatchObject({ versions: [{ version: 1 }] });
  });

  test("takes back a folder Builder worked in, emptying only its own working folders", async () => {
    await place(join(root, "own", ".inputs", ".gitignore"), BOOKKEEPING_MARK);
    await place(join(root, "own", ".inputs", "old", "brief.md"), "# Old");
    await place(join(root, "own", "README.md"), "# Mine");
    const answer = await create(join(root, "own"));
    expect(answer.status).toBe(200);
    expect(await readdir(join(root, "own", ".inputs"))).toEqual([".gitignore"]);
    expect(await Bun.file(join(root, "own", "README.md")).text()).toBe(
      "# Mine",
    );
  });

  test.each([
    ["none", undefined, "none"],
    ["none", "sandbox", "sandbox"],
    ["sandbox", "none", "none"],
  ] as const)(
    "with %s as the default and %p chosen, starts a new project in %s",
    async (saved, isolation, started) => {
      defaultIsolation = saved;
      const path = join(root, "own");
      const { projectId } = await mutate("create_project", {
        title: "Mode",
        appFolder: { path, ...(isolation ? { isolation } : {}) },
      });
      expect(recordOf(projectId)?.appFolder).toEqual({
        path,
        isolation: started,
      });
    },
  );

  test("switches a mode only in a folder project, on a server that takes folders", async () => {
    const { projectId } = await create(join(root, "own"));
    const stored = await mutate("create_project", { title: "Stored" });
    const switched = (id: string) =>
      mutate("set_isolation", { isolation: "none" }, id);
    expect((await switched(projectId)).status).toBe(200);
    expect(recordOf(projectId)?.appFolder?.isolation).toBe("none");
    expect(await switched(stored.projectId)).toMatchObject({
      status: 409,
      body: { code: "app_folder_missing" },
    });
    spies.push(spyOn(localSession, "isSingleUserMode").mockReturnValue(false));
    expect(await switched(projectId)).toMatchObject({
      status: 409,
      body: { code: "unsupported_server" },
    });
  });

  test("gives a folder to only one of two projects made at once", async () => {
    const answers = await Promise.all([
      create(join(root, "own")),
      create(join(root, "own")),
    ]);
    expect(answers.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
  });

  test("never carries the folder into a new version, and takes a folder only at creation", async () => {
    const { projectId } = await create(join(root, "own"));
    const version = await mutate("version_project", {
      title: "Folder, again",
      sourceProjectId: projectId,
    });
    expect(version.status).toBe(200);
    expect(recordOf(version.projectId)?.appFolder).toBeUndefined();
    const appFolder = { path: join(root, "elsewhere") };
    for (const [command, payload] of [
      ["rename_project", { title: "Renamed", appFolder }],
      [
        "version_project",
        { title: "Again", sourceProjectId: projectId, appFolder },
      ],
    ] as const) {
      const refused = await mutate(command, payload, projectId);
      expect(refused).toMatchObject({
        status: 400,
        body: { code: "invalid_mutation" },
      });
    }
    expect(recordOf(projectId)?.appFolder).toEqual({
      path: join(root, "own"),
      isolation: "sandbox",
    });
  });
});
