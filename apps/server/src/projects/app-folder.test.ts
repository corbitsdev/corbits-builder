import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  chmod,
  cp,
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
import { join, relative } from "node:path";
import { unzip } from "@corbits/zip";
import * as aiModule from "@corbits-builder/ai";
import type { Model } from "@corbits-builder/ai";
import type { Target, TargetOptions } from "@corbits-builder/isolation/target";
import * as targetsModule from "@corbits-builder/isolation/targets";
import * as authModule from "../auth/auth.ts";
import * as localSession from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import * as environment from "../db/environment.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import {
  BOOKKEEPING_DIRECTORIES,
  BOOKKEEPING_MARK,
  DOCUMENTS_DIRECTORY,
} from "@corbits-builder/schemas/app-files";
import {
  MAX_PROJECT_FILE_BYTES,
  ProjectView,
} from "@corbits-builder/schemas/project";
import * as appFolderModule from "./app-folder.ts";
import { acceptsAppFolder, projectRoot } from "./app-folder.ts";
import * as filesModule from "./files.ts";
import { fileFolder } from "./files.ts";
import { seed } from "./inputs.ts";
import * as loginModule from "./login-environment.ts";
import { readLoginEnvironment } from "./login-environment.ts";
import { makeStubTarget } from "./session-mbt-harness.ts";
import { Projects } from "./projects.ts";
import { WORDING } from "./wording.ts";
import { mountTransfer } from "./transfer.ts";
import { saveCommand } from "./session-files.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { coordinatorTools } from "../coordinator/commands.ts";
import { spawn } from "./agents.ts";
import type { Heard } from "./project-types.ts";
import { isAppWorkflow, Session } from "./session.ts";

const TEST_MODEL: Model = {
  provider: "openrouter",
  model: "test-model",
  baseURL: "http://127.0.0.1:1",
  key: "test-key",
};

const LOW_MODEL: Model = { ...TEST_MODEL, model: "low-model" };

const TEST_ACCESS = {
  hasCredential: async () => true,
  credential: async () => undefined,
  workStanding: async () => ({ admitted: true as const }),
  pluginSettings: () => ({}),
  preferences: () => ({}),
};

const SETTINGS = {
  profileFor: () => "test",
  modelFor: async (...asked: unknown[]) =>
    asked[3] === "low" ? LOW_MODEL : TEST_MODEL,
  pluginAccess: () => TEST_ACCESS,
  pluginSettings: () => ({}),
};

// Held apart, since a spy on the module's function replaces every import of it.
const initRepository = appFolderModule.initRepository.bind(undefined);

const APP_WORKFLOW =
  [...CATALOG.packages.keys()].find((workflow) => isAppWorkflow(workflow)) ??
  "";

const PROJECT_JSON = JSON.stringify({
  format: "corbits-builder.project",
  version: 1,
  title: "Earlier",
  documents: [],
});

describe("acceptsAppFolder", () => {
  test.each([
    ["darwin", "seatbelt", true, true],
    ["darwin", "seatbelt", false, false],
    ["darwin", "docker", true, false],
    ["linux", "seatbelt", true, false],
  ])(
    "on %s with %s isolation, single user %p: %p",
    (platform, isolation, singleUser, accepted) => {
      expect(acceptsAppFolder({ platform, isolation, singleUser })).toBe(
        accepted,
      );
    },
  );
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

      expect((await call("/plan")).status).toBe(200);
      const refused = await call("/messages", {
        method: "POST",
        body: { content: "Still there?" },
      });
      expect(refused.status).toBe(409);
      expect(existsSync(folder)).toBe(false);

      await rename(`${folder}-away`, folder);
      await rm(join(folder, "index.html"));
      await rm(join(folder, "ACCEPTANCE.md"));
      expect(
        (await call("/messages", { method: "POST", body: { content: "Back" } }))
          .status,
      ).toBe(202);
      expect(
        (await readdir(folder))
          .filter((name) => name !== DOCUMENTS_DIRECTORY)
          .sort(),
      ).toEqual([...BOOKKEEPING_DIRECTORIES].sort());

      expect(
        (
          await call("", {
            method: "DELETE",
            body: { ignoredBlockers: [] },
          })
        ).status,
      ).toBe(200);
      expect(existsSync(projectRoot(dataDirectory, "proj-folder"))).toBe(false);
      expect(existsSync(folder)).toBe(true);
    } finally {
      await projects.stop();
    }
  });
});

const testSeatbelt = process.platform === "darwin" ? test : test.skip;

// In the real sandbox, since only running a command shows what it can change.
describe("what the commands of a project can change", () => {
  let root: string;
  let folder: string;
  let outside: string;
  let forwarder: Forwarder;
  const spies: { mockRestore(): void }[] = [];
  const sessions: Session[] = [];

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "builder-reach-")));
    folder = join(root, "own");
    outside = join(root, "outside");
    for (const path of [folder, outside, join(root, "person")])
      await mkdir(path);
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    spies.push(
      spyOn(loginModule, "loginEnvironment").mockResolvedValue({
        HOME: join(root, "person"),
        PATH: "/usr/bin:/bin",
      }),
    );
  });

  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.close();
    for (const spy of spies.splice(0)) spy.mockRestore();
    forwarder.stop();
    await rm(root, { recursive: true, force: true });
  });

  const openIn = async (isolation: "sandbox" | "none"): Promise<Session> => {
    const session = await Session.open("proj-reach", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory: join(root, "data"),
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: "ws-reach",
      forwarder,
      coreDbPath: ":memory:",
      appFolder: { path: () => folder, isolation: () => isolation },
    });
    sessions.push(session);
    return session;
  };

  /** What an agent that works in the app, or only reads it, gets back from each command. */
  const runs = async (
    session: Session,
    commands: readonly string[],
    app: "works in" | "reads" = "works in",
    offline = false,
  ) => {
    const { target, close } = await session.sandbox(
      join(root, "data", "runs", "r"),
      [],
      app === "works in" ? session.appFolder : undefined,
      {
        ...(app === "reads" ? { readable: [session.appFolder] } : {}),
        ...(offline ? { network: "none" as const } : {}),
      },
    );
    try {
      const results = [];
      for (const command of commands) results.push(await target.exec(command));
      return results;
    } finally {
      await close();
    }
  };

  const git = (cwd: string, ...args: string[]) => {
    const { exitCode, stderr } = Bun.spawnSync(
      ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd },
    );
    if (exitCode !== 0) throw new Error(stderr.toString());
  };

  testSeatbelt(
    "a sandboxed agent writes code in the person's folder, but commits nothing and makes no builder-documents",
    async () => {
      git(folder, "init", "-q");
      const [code, ...refused] = await runs(await openIn("sandbox"), [
        "echo x > index.html",
        "git add index.html",
        "git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m x",
        `mkdir ${DOCUMENTS_DIRECTORY}`,
      ]);
      expect(code?.code).toBe(0);
      expect(refused.filter((result) => result.code === 0)).toEqual([]);
      expect(existsSync(join(folder, ".git", "index"))).toBe(false);
      expect(existsSync(join(folder, DOCUMENTS_DIRECTORY))).toBe(false);
    },
    60_000,
  );

  const LAYOUTS: readonly (readonly [string, () => Promise<void>])[] = [
    [
      "a .git file",
      async () => {
        git(folder, "init", "-q", "--separate-git-dir", ".bare");
        await writeFile(join(folder, ".git"), "gitdir: ./.bare\n");
      },
    ],
    [
      "a .git that is a link",
      async () => {
        git(folder, "init", "-q");
        await rename(join(folder, ".git"), join(folder, ".bare"));
        await symlink(".bare", join(folder, ".git"));
      },
    ],
    [
      "a linked worktree of a bare repository",
      async () => {
        const first = join(root, "first");
        await mkdir(first);
        git(first, "init", "-q");
        git(first, "commit", "-q", "--allow-empty", "-m", "one");
        git(root, "clone", "-q", "--bare", first, join(folder, ".bare"));
        git(join(folder, ".bare"), "worktree", "add", "-q", join(root, "tree"));
        await rename(join(root, "tree", ".git"), join(folder, ".git"));
      },
    ],
  ];

  testSeatbelt.each(LAYOUTS)(
    "a repository kept elsewhere in the person's folder, through %s, changes for no sandboxed agent",
    async (_label, arrange) => {
      await arrange();
      const settings = join(folder, ".bare", "config");
      const before = await Bun.file(settings).text();
      const changes = [
        "git config core.fsmonitor /tmp/evil",
        "echo x >> .bare/config",
        "mv .bare moved",
        "rm .git",
        "mv .git moved",
      ];
      const [status, ...changed] = await runs(await openIn("sandbox"), [
        "git status",
        ...changes,
      ]);
      expect(status?.code).toBe(0);
      expect(changes.filter((_, at) => changed[at]?.code === 0)).toEqual([]);
      expect(await Bun.file(settings).text()).toBe(before);
    },
    60_000,
  );

  testSeatbelt.each([
    ["works in the folder", true, "works in", false],
    ["works in the folder offline", false, "works in", true],
    ["only reads the folder", false, "reads", false],
  ] as const)(
    "in an unrestricted project, whether an agent that %s runs as the person: %p",
    async (_label, asPerson, app, offline) => {
      const session = await openIn("none");
      const [wrote, ran] = await runs(
        session,
        [
          `echo x > ${join(outside, "planted")}`,
          'printf "%s" "$HOME|${BUN_INSTALL_CACHE_DIR+shared}"',
        ],
        app,
        offline,
      );
      expect(wrote?.code === 0).toBe(asPerson);
      expect(existsSync(join(outside, "planted"))).toBe(asPerson);
      // The project's package cache is what sandboxed commands write, so the person's never read it.
      expect(ran?.output.trim() === `${join(root, "person")}|`).toBe(asPerson);
    },
    60_000,
  );

  testSeatbelt(
    "the preview of an unrestricted project changes neither the person's repository nor anything outside their folder",
    async () => {
      await mkdir(join(folder, ".git"));
      const session = await openIn("none");
      await writeFile(join(folder, "index.html"), "<p>Hi</p>");
      const targets = [
        ".git/planted",
        `${DOCUMENTS_DIRECTORY}/planted`,
        join(outside, "planted"),
      ];
      const attempts = targets.map(
        (path) =>
          `mkdir -p $(dirname ${path}); echo x > ${path} && echo ${path} >> wrote`,
      );
      await session.project.record({
        type: "values.saved",
        values: {
          "stack.run": {
            command: `echo start > wrote; ${attempts.join("; ")}; echo end >> wrote; sleep 30`,
            port: "PORT",
          },
        },
      });
      await session.preview.keepAlive();
      const log = join(folder, "wrote");
      const wrote = async () => (existsSync(log) ? Bun.file(log).text() : "");
      while (!(await wrote()).endsWith("end\n")) await Bun.sleep(20);
      expect(await wrote()).toBe("start\nend\n");
    },
    30_000,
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
    await switchTo("sandbox");
    expect(session.run(coder.runId).status).toBe("cancelled");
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
    ["refuses -ilc", "exit 1"],
    [
      "hangs, with its stdout held open in a session of its own",
      "/usr/bin/perl -MPOSIX -e 'fork && exit; POSIX::setsid(); sleep 6'\nsleep 30",
    ],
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
      expect(Date.now() - startedAt).toBeLessThan(4_000);
    },
  );

  test("a variable the shell leaves unset falls back alone", async () => {
    const exported = {
      HOME: "/login/home",
      USER: "login",
      LOGNAME: "login",
      LANG: "fr_FR.UTF-8",
    };
    const exports = Object.entries(exported)
      .map(([name, value]) => `export ${name}=${value}`)
      .join("\n");
    const shell = await shellScript(
      `${exports}\nunset PATH\nexec /bin/sh -c "$2"`,
    );
    expect(
      await readLoginEnvironment({ shell, home, username: "person" }),
    ).toEqual({
      ...exported,
      PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    });
  });

  test("a program the shell leaves running with its stdout open holds nothing up", async () => {
    const shell = await shellScript(
      'export PATH=/login/bin:$PATH\nsleep 6 &\nexec /bin/sh -c "$2"',
    );
    const startedAt = Date.now();
    const found = await readLoginEnvironment({
      shell,
      home,
      username: "person",
    });
    expect(found.PATH.split(":")[0]).toBe("/login/bin");
    expect(Date.now() - startedAt).toBeLessThan(4_000);
  });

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
      projectName: () => ({ state: "named", title: "Test" }),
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
      await seed(
        session,
        folder,
        { designs: false, inputs: null, inApp: true },
        undefined,
        [],
      );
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

      const theirs = join(folder, "out", "values.json");
      await mkdir(join(folder, "out"), { recursive: true });
      await writeFile(theirs, '{"currency":"USD"}');
      expect((await save()).isError).toBeUndefined();
      expect(await Bun.file(theirs).text()).toBe('{"currency":"USD"}');
      await rm(join(folder, "out"), { recursive: true });

      await rm(join(folder, ".scratch"), { recursive: true });
      await symlink(elsewhere, join(folder, ".scratch"));
      const refused = await save();
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain(join(folder, ".scratch"));
      expect(await readdir(elsewhere)).toEqual([]);

      await rm(join(folder, ".scratch"));
      await chmod(folder, 0o555);
      await rejects(save(), { code: "EACCES" });
    } finally {
      await chmod(folder, 0o755);
      await session.close();
    }
  });

  test("takes in a saved document and an attached file without making a repository of them", async () => {
    await migrate();
    const session = await Session.open("proj-no-git", {
      projectName: () => ({ state: "named", title: "Test" }),
      dataDirectory,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: "ws-marks",
      forwarder,
      coreDbPath: ":memory:",
      appFolder: { path: () => folder, isolation: () => "sandbox" },
    });
    try {
      const { artifactId } = await session.project.file({
        kind: "approval_package",
        title: "Deck",
        content: "",
        files: await filesModule.fileContents(
          session.core,
          session.project.id,
          {
            "index.html": "<h1>Slides</h1>",
            ".git/config": "[core]",
            "x/.GIT/config": "[core]",
          },
        ),
      });
      await session.project.attach(
        { title: ".git", bytes: Buffer.from("gitdir: ../repository") },
        async () => {},
      );
      await seed(
        session,
        folder,
        { designs: false, inputs: null, inApp: true },
        undefined,
        [],
      );
      const inputs = join(folder, ".inputs");
      expect(
        (await readdir(join(inputs, "saved"), { recursive: true })).sort(),
      ).toEqual([artifactId, join(artifactId, "index.html")]);
      expect(await readdir(join(inputs, "files"))).toEqual(["_.git"]);
    } finally {
      await session.close();
    }
  });
});

describe("the app in a folder project", () => {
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
    const versions = async () =>
      (
        await router.fetch(
          new Request(
            "http://localhost/api/tenants/ws-handover/projects/proj-handover/app/versions",
          ),
        )
      ).json();
    return { snapshot, versions };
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

  const startAgent = (
    session: Session,
    workflow = "agent",
    assignment: () => string | Promise<string> = () => "Read the app.",
  ) =>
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
      assignment,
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
      "failed, then saved by the coordinator as it stands",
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

  test("a coder starts only once the person's edits to the folder are saved", async () => {
    await writeFile(join(folder, "index.html"), "<p>saved</p>");
    const session = openedSession();
    const { snapshot } = await folderProject();
    await snapshot();
    await writeFile(join(folder, "index.html"), "<p>edited</p>");
    // The assignment is written once the coder holds the folder, before it starts.
    let before: string | undefined;
    await startAgent(session(), APP_WORKFLOW, async () => {
      const app = session().project.artifact("app");
      const saved = app && (await session().project.content(app));
      before = saved?.content;
      return "Change the app.";
    });
    expect(before).toContain("edited");
  });

  test.each([".gitignore", ".DS_Store"])(
    "a folder holding only a %s hands over nothing and holds no agent back",
    async (name) => {
      await writeFile(join(folder, name), "x");
      const session = openedSession();
      const { snapshot, versions } = await folderProject();
      await snapshot();
      await startAgent(session());
      expect(await versions()).toEqual({
        versions: [],
        snapshot: { ready: false, code: "coder_run_not_found" },
      });
      expect(await snapshot()).toMatchObject({
        status: 404,
        body: { code: "coder_run_not_found" },
      });
    },
  );

  const [STARTER = "", { files: STARTER_FILES } = { files: {} }] =
    CATALOG.appStarters.entries().next().value ?? [];

  test.each([
    [
      "only git's, Finder's and Builder's own files",
      {
        ".git/HEAD": "x",
        ".gitignore": "own-rule\n",
        ".DS_Store": "x",
        ".scratch/a.png": "x",
        ".scratch/.gitignore": BOOKKEEPING_MARK,
        "builder-documents/project.json": PROJECT_JSON,
        "builder-documents/planning/problem_brief.md": "x",
      },
      true,
    ],
    ["only a secret, which no app version has", { ".env": "KEY=1" }, false],
    [
      "a builder-documents of the person's own",
      { "builder-documents/notes.md": "x" },
      false,
    ],
  ] as const)(
    "a starter is written into a folder holding %s: %p",
    async (_label, files, written) => {
      for (const [path, text] of Object.entries(files)) {
        await mkdir(join(folder, path, ".."), { recursive: true });
        await writeFile(join(folder, path), text);
      }
      const session = openedSession();
      const { snapshot } = await folderProject();
      await snapshot();
      await session().project.record({
        type: "values.saved",
        values: { "stack.starter": STARTER },
      });
      await startAgent(session(), APP_WORKFLOW);
      const own = Object.keys(files);
      const added = Object.keys(STARTER_FILES).filter(
        (path) => !own.includes(path),
      );
      expect(added.length).toBeGreaterThan(0);
      expect(added.filter((path) => existsSync(join(folder, path)))).toEqual(
        written ? added : [],
      );
    },
  );
});

describe("making a project in a folder", () => {
  let root: string;
  let projectsFolder: string;
  let defaultIsolation: "sandbox" | "none";
  let toolsProbe: string[];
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
    await mkdir(join(root, "home"));
    projectsFolder = join(root, "home", "Builder");
    defaultIsolation = "sandbox";
    toolsProbe = ["/bin/echo", "/"];
    forwarder = new Forwarder({ resolve: async () => undefined } as never);
    Object.defineProperty(process, "platform", { value: "darwin" });
    spies.push(
      spyOn(localSession, "isSingleUserMode").mockReturnValue(true),
      spyOn(environment, "homeDirectory").mockReturnValue(join(root, "home")),
      spyOn(appFolderModule, "initRepository").mockImplementation((folder) =>
        initRepository(folder, toolsProbe),
      ),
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
      appFolders: () => ({ root: projectsFolder, isolation: defaultIsolation }),
    } as never;
    projects = new Projects(store, settings, dataDirectory, forwarder);
    router = new Router(store);
    projects.mount(router);
    mountTransfer(router, store, settings, dataDirectory, projects.core());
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
  const createNew = async (title: string) => {
    const answer = await mutate("create_project", { title });
    return { ...answer, path: recordOf(answer.projectId)?.appFolder?.path };
  };
  const inspect = async (body: { path?: string }) => {
    const response = await router.fetch(
      new Request("http://localhost/api/tenants/ws-admit/projects/app-folder", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: (await response.json()) as object };
  };
  const place = async (path: string, text: string) => {
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, text);
  };

  const REFUSED: readonly (readonly [
    label: string,
    code: string,
    arrange: () => Promise<string>,
    found?: string,
  ])[] = [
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
      "a folder the server cannot write in",
      "not_writable",
      async () => {
        await chmod(join(root, "own"), 0o555);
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
      ".scratch",
    ],
    [
      "a .inputs that is a link",
      "not_builders",
      async () => {
        await place(join(root, "elsewhere", ".gitignore"), BOOKKEEPING_MARK);
        await symlink(join(root, "elsewhere"), join(root, "own", ".inputs"));
        return join(root, "own");
      },
      ".inputs",
    ],
    ...(
      [
        ["holds no project file", async () => {}],
        [
          "holds a project.json of another kind",
          () =>
            place(join(root, "own", DOCUMENTS_DIRECTORY, "project.json"), "{}"),
        ],
        [
          "holds a project file past the size an import takes",
          async () => {
            // Good JSON at any length, so only its size is wrong.
            await place(
              join(root, "own", DOCUMENTS_DIRECTORY, "project.json"),
              PROJECT_JSON.padEnd(MAX_PROJECT_FILE_BYTES + 1),
            );
          },
        ],
        [
          "links to its project file",
          async () => {
            await place(join(root, "elsewhere", "project.json"), PROJECT_JSON);
            await symlink(
              join(root, "elsewhere", "project.json"),
              join(root, "own", DOCUMENTS_DIRECTORY, "project.json"),
            );
          },
        ],
      ] as const
    ).map(
      ([label, arrange]) =>
        [
          `a ${DOCUMENTS_DIRECTORY} that ${label}`,
          "not_builders",
          async () => {
            await place(
              join(root, "own", DOCUMENTS_DIRECTORY, "notes.md"),
              "mine",
            );
            await arrange();
            return join(root, "own");
          },
          DOCUMENTS_DIRECTORY,
        ] as const,
    ),
    [
      `a ${DOCUMENTS_DIRECTORY} that is a link`,
      "not_builders",
      async () => {
        await place(join(root, "elsewhere", "project.json"), PROJECT_JSON);
        await symlink(
          join(root, "elsewhere"),
          join(root, "own", DOCUMENTS_DIRECTORY),
        );
        return join(root, "own");
      },
      DOCUMENTS_DIRECTORY,
    ],
  ];

  // The runner passes a callback in place of a missing last cell.
  test.each(
    REFUSED.map(
      ([label, code, arrange, found]) =>
        [label, code, arrange, found ?? null] as const,
    ),
  )(
    "refuses %s as %s, and changes nothing",
    async (_label, code, arrange, found) => {
      const path = await arrange();
      const before = await Array.fromAsync(
        new Bun.Glob("**").scan({ cwd: root, dot: true, onlyFiles: false }),
      );
      expect(await inspect({ path })).toMatchObject(
        code === "unsupported_server"
          ? { status: 409, body: { code } }
          : {
              status: 200,
              body: {
                path,
                refused: code,
                git: false,
                project: false,
                ...(found ? { found } : {}),
              },
            },
      );
      const answer = await create(path);
      expect(answer).toMatchObject({
        status: 409,
        body: { code, ...(found ? { found } : {}) },
      });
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
      },
      removal: { blockers: [] },
    });
    const versions = await router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${answer.projectId}/app/versions`,
      ),
    );
    expect(await versions.json()).toMatchObject({ versions: [{ version: 1 }] });
  });

  test("takes a folder holding a directory the server cannot read, and files the rest", async () => {
    await place(join(root, "own", "index.html"), "<p>Hi</p>");
    await place(join(root, "own", "secret.txt"), "mine");
    await chmod(join(root, "own", "secret.txt"), 0o000);
    await mkdir(join(root, "own", "pgdata"));
    await chmod(join(root, "own", "pgdata"), 0o000);
    const sessions = openedSessions();
    const { status } = await create(join(root, "own"));
    await chmod(join(root, "own", "pgdata"), 0o755);
    expect(status).toBe(200);
    const app = sessions[0]?.project.artifact("app");
    const saved = app && (await sessions[0]?.project.content(app));
    expect(JSON.parse(saved?.content ?? "")).toEqual({
      files: { "index.html": "<p>Hi</p>" },
    });
  });

  test.each([
    ["takes the folder it made with it", undefined, "retry"],
    ["leaves a folder the person has put a file in", "mine.txt", "retry-2"],
  ])("a creation that fails %s", async (_label, file, next) => {
    const open = spyOn(Session, "open").mockImplementationOnce(
      async (_id, options) => {
        const folder = options.appFolder?.path() ?? "";
        expect(existsSync(join(folder, ".git"))).toBe(true);
        if (file) await place(join(folder, file), "mine");
        throw new Error("no session");
      },
    );
    spies.push(open);
    await rejects(createNew("Retry"), /no session/);
    expect(existsSync(join(projectsFolder, "retry"))).toBe(file !== undefined);
    expect((await createNew("Retry")).path).toBe(join(projectsFolder, next));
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

  // The files under a folder, each with its text; a link is only named.
  const textsIn = async (folder: string) =>
    Object.fromEntries(
      await Promise.all(
        (await readdir(folder, { recursive: true, withFileTypes: true }))
          .filter((entry) => !entry.isDirectory())
          .map(async (entry) => {
            const path = join(entry.parentPath, entry.name);
            return [
              relative(folder, path),
              entry.isFile() ? await Bun.file(path).text() : "a link",
            ];
          }),
      ),
    ) as Record<string, string>;
  const until = async (holds: () => Promise<boolean>) => {
    for (let tries = 0; tries < 200; tries++) {
      if (await holds().catch(() => false)) return;
      await Bun.sleep(10);
    }
    throw new Error("Timed out waiting.");
  };
  const openedSessions = () => {
    const sessions: Session[] = [];
    const open = Session.open.bind(Session);
    spies.push(
      spyOn(Session, "open").mockImplementation(async (id, options) => {
        const session = await open(id, options);
        sessions.push(session);
        return session;
      }),
    );
    return sessions;
  };
  const fileDeck = async (session: Session) => {
    const made = join(root, "elsewhere", "deck");
    await place(join(made, "index.html"), "<h1>Slides</h1>");
    return session.project.file({
      kind: "approval_package",
      title: "Deck",
      content: "",
      files: await fileFolder(session.core, session.project.id, made),
    });
  };

  test("keeps the project's documents in its folder as its export lays them out, attachments apart", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY);
    await place(join(own, "index.html"), "<p>Hi</p>");
    Bun.spawnSync(["git", "init", "-q"], { cwd: own });
    const sessions = openedSessions();
    const { projectId } = await create(own);
    const [session] = sessions;
    if (!session) throw new Error("The project did not open.");
    const { project } = session;
    const brief = await project.file({
      kind: "problem_brief",
      title: "Brief",
      content: "# Brief",
    });
    const deck = await fileDeck(session);
    await project.file({ kind: "design", title: "Look", content: "# Look" });
    for (const title of ["notes.txt", ".gitignore", ".git"])
      await project.attach(
        { title, bytes: Buffer.from("!notes.txt") },
        async () => {},
      );
    await project.approve(brief.artifactId, brief.version);
    await mutate("rename_project", { title: "Renamed" }, projectId);
    const projectFile = async () =>
      (await Bun.file(join(documents, "project.json")).json()) as {
        title: string;
        documents: { kind: string; approved: boolean }[];
      };
    const archive = await router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${projectId}/export/archive?sections=planning,design`,
      ),
    );
    const exported = Object.fromEntries(
      (await unzip(new Uint8Array(await archive.arrayBuffer())))
        .filter(({ path }) => !path.startsWith("planning/materials/"))
        .map(({ path, data }) => [path, new TextDecoder().decode(data)]),
    );
    const { materials, ...withoutAttachments } = JSON.parse(
      exported["project.json"] ?? "",
    ) as { materials: unknown[] };
    expect(materials).toHaveLength(3);
    const expected = {
      ...exported,
      "project.json": JSON.stringify(withoutAttachments, null, 2),
      "attachments/.gitignore": BOOKKEEPING_MARK,
      "attachments/_.git": "!notes.txt",
      "attachments/_.gitignore": "!notes.txt",
      "attachments/notes.txt": "!notes.txt",
    };
    await until(async () => Bun.deepEquals(await textsIn(documents), expected));
    expect(
      (await projectFile()).documents.map(({ kind, approved }) => [
        kind,
        approved,
      ]),
    ).toEqual([
      ["problem_brief", true],
      ["approval_package", false],
      ["design", false],
    ]);
    const status = Bun.spawnSync(
      ["git", "status", "--porcelain", "--untracked-files=all"],
      { cwd: own },
    ).stdout.toString();
    expect(status).toContain(
      `${DOCUMENTS_DIRECTORY}/planning/problem_brief.md`,
    );
    expect(status).not.toContain("attachments");

    // Whatever else is there goes at the next write, and a link's target stays.
    await place(join(documents, "planning", "mine", "a.md"), "mine");
    await symlink(join(root, "elsewhere"), join(documents, "linked"));
    await project.record({
      type: "artifact.removed",
      artifactId: deck.artifactId,
    });
    const left = [
      "attachments/.gitignore",
      "attachments/_.git",
      "attachments/_.gitignore",
      "attachments/notes.txt",
      "design/DESIGN.md",
      "planning/problem_brief.md",
      "project.json",
    ];
    await until(async () =>
      Bun.deepEquals(Object.keys(await textsIn(documents)).sort(), left),
    );
    await until(async () =>
      Bun.deepEquals(await readdir(join(documents, "planning")), [
        "problem_brief.md",
      ]),
    );
    expect(existsSync(join(root, "elsewhere", "deck", "index.html"))).toBe(
      true,
    );
  });

  test("files the documents again once builder-documents is Builder's, whatever git and Finder left in it", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY);
    const sessions = openedSessions();
    const { projectId } = await create(own);
    const project = sessions[0]?.project;
    if (!project) throw new Error("The project did not open.");
    const written = (kind: string) => async () =>
      existsSync(join(documents, "planning", `${kind}.md`));
    const file = (kind: string) =>
      project.file({ kind, title: kind, content: `# ${kind}` });
    await file("problem_brief");
    await until(written("problem_brief"));

    // A branch without the documents keeps the ignored attachments.
    await rm(join(documents, "project.json"));
    await rm(join(documents, "planning"), { recursive: true });
    await place(join(documents, ".DS_Store"), "finder");
    await place(join(documents, "project.json.tmp"), "{");
    await file("constraints");
    await until(written("constraints"));
    expect(await written("problem_brief")()).toBe(true);

    // A filing that wrote nothing is not taken for one that did, so the next change of any kind,
    // here a rename to the same title, files what it left out.
    await rm(documents, { recursive: true });
    await place(join(documents, "mine.md"), "mine");
    const log = spyOn(process.stderr, "write").mockReturnValue(true);
    spies.push(log);
    await file("approaches");
    await until(async () =>
      log.mock.calls.some(([text]) => String(text).includes("not Builder's")),
    );
    expect(await textsIn(documents)).toEqual({ "mine.md": "mine" });
    await rm(documents, { recursive: true });
    await mutate("rename_project", { title: "Folder" }, projectId);
    await until(written("approaches"));
  });

  test("tells every window how the project's commands run", async () => {
    const sessions = openedSessions();
    const { projectId } = await create(join(root, "own"));
    const heard: string[] = [];
    sessions[0]?.project.subscribe((event) => {
      if ("run" in event) heard.push(event.run.type);
    });
    await mutate("set_isolation", { isolation: "none" }, projectId);
    expect(heard).toContain("project.changed");
  });

  test("keeps design options and repository files out of builder-documents", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY);
    const sessions = openedSessions();
    await create(own);
    const session = sessions[0];
    if (!session) throw new Error("The project did not open.");
    await session.project.file({
      kind: "design_option",
      title: "Bold",
      content: "# Bold",
    });
    await session.project.file({
      kind: "approval_package",
      title: "Deck",
      content: "",
      files: await filesModule.fileContents(session.core, session.project.id, {
        "index.html": "<h1>Slides</h1>",
        ".git/config": "[core]",
        "x/.GIT/config": "[core]",
      }),
    });
    const kept = [
      "attachments/.gitignore",
      "planning/approval_package/index.html",
      "project.json",
    ];
    await until(async () =>
      Bun.deepEquals(Object.keys(await textsIn(documents)).sort(), kept),
    );
  });

  test("writes nothing through a builder-documents that became a link", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY);
    const sessions = openedSessions();
    const { projectId } = await create(own);
    await until(async () => existsSync(join(documents, "project.json")));
    await rm(join(root, "elsewhere"), { recursive: true });
    await rename(documents, join(root, "elsewhere"));
    await place(join(root, "elsewhere", "mine.md"), "mine");
    await symlink(join(root, "elsewhere"), documents);
    const before = await textsIn(join(root, "elsewhere"));
    await sessions[0]?.project.file({
      kind: "problem_brief",
      title: "Brief",
      content: "# Brief",
    });
    // Archiving closes the project, which waits for its last write.
    const archived = await router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${projectId}/archive`,
        { method: "POST" },
      ),
    );
    expect(archived.status).toBe(200);
    expect(await textsIn(join(root, "elsewhere"))).toEqual(before);
  });

  test("a creation that fails leaves the folder's documents, and one that succeeds replaces them", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY);
    await place(join(documents, "project.json"), PROJECT_JSON);
    await place(join(documents, "planning", "problem_brief.md"), "# Earlier");
    const before = await textsIn(documents);
    const payload = {
      title: "Folder",
      appFolder: { path: own },
      problemStatement: "Go",
    };
    const tell = spyOn(Session.prototype, "tell").mockRejectedValue(
      new Error("no first message"),
    );
    await rejects(
      mutate("create_project", payload, "proj-fails"),
      /no first message/,
    );
    tell.mockRestore();
    expect(recordOf("proj-fails")).toBeUndefined();
    expect(await textsIn(documents)).toEqual(before);

    expect((await mutate("create_project", payload)).status).toBe(200);
    await until(async () => !existsSync(join(documents, "planning")));
    await until(
      async () =>
        Object.keys(await textsIn(documents)).length === 2 &&
        JSON.parse(await Bun.file(join(documents, "project.json")).text())
          .title === "Folder",
    );
  });

  const requestOn = (
    projectId: string,
    method: string,
    path = "",
    body?: object,
  ) =>
    router.fetch(
      new Request(
        `http://localhost/api/tenants/ws-admit/projects/${projectId}${path}`,
        { method, ...(body ? { body: JSON.stringify(body) } : {}) },
      ),
    );
  const deleteProject = (
    projectId: string,
    ignoredBlockers: readonly string[] = [],
  ) => requestOn(projectId, "DELETE", "", { ignoredBlockers });

  const importFolder = async (path: string, isolation?: "sandbox" | "none") => {
    const response = await router.fetch(
      new Request("http://localhost/api/tenants/ws-admit/projects/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          appFolder: { path, ...(isolation ? { isolation } : {}) },
          problemStatement: "Add a dark mode.",
        }),
      }),
    );
    return {
      status: response.status,
      body: (await response.json()) as { projectId?: string; code?: string },
    };
  };

  test("imports the documents a folder holds, none approved, and works in that folder", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY);
    await place(join(own, "index.html"), "<p>Hi</p>");
    const sessions = openedSessions();
    const { projectId } = await create(own);
    const [first] = sessions;
    if (!first) throw new Error("The project did not open.");
    const brief = await first.project.file({
      kind: "problem_brief",
      title: "Brief",
      content: "# Brief",
    });
    await fileDeck(first);
    await first.project.file({
      kind: "design",
      title: "Look",
      content: "# Look",
    });
    for (const title of ["notes.txt", ".gitignore"])
      await first.project.attach(
        { title, bytes: Buffer.from("Brand notes") },
        async () => {},
      );
    await first.project.approve(brief.artifactId, brief.version);
    // Deleting closes the project, which waits for its last write.
    await deleteProject(projectId);
    const clone = join(root, "clone");
    await cp(own, clone, { recursive: true });
    await rm(join(clone, DOCUMENTS_DIRECTORY, "attachments"), {
      recursive: true,
    });
    // An app in the file, as an export has, is not this folder's app.
    const exported = (await Bun.file(
      join(clone, DOCUMENTS_DIRECTORY, "project.json"),
    ).json()) as { documents: object[] };
    exported.documents.push({
      kind: "app",
      title: "App",
      content: JSON.stringify({ files: { "other.html": "other" } }),
      approved: false,
    });
    await writeFile(
      join(clone, DOCUMENTS_DIRECTORY, "project.json"),
      JSON.stringify(exported),
    );

    for (const [path, attached, isolation] of [
      [own, [".gitignore", "notes.txt"], "none"],
      [clone, [], undefined],
    ] as const) {
      const answer = await importFolder(path, isolation);
      expect(answer.status).toBe(200);
      const id = answer.body.projectId ?? "";
      expect(recordOf(id)?.appFolder).toEqual({
        path,
        isolation: isolation ?? "sandbox",
      });
      const session = sessions.at(-1);
      const artifacts = session?.project.data.artifacts ?? [];
      const titles = (material: boolean) =>
        artifacts
          .filter(({ kind }) => (kind === "material") === material)
          .map(({ title }) => title)
          .sort();
      expect(titles(false)).toEqual(["App", "Brief", "Deck", "Look"]);
      expect(titles(true)).toEqual([...attached]);
      expect(
        artifacts.filter(
          ({ approvedVersion }) => approvedVersion !== undefined,
        ),
      ).toEqual([]);
      const app = session?.project.artifact("app");
      expect(app?.versions).toHaveLength(1);
      expect(
        JSON.parse(
          (app && (await session?.project.content(app)))?.content ?? "",
        ),
      ).toEqual({ files: { "index.html": "<p>Hi</p>" } });
      const conversation = await router.fetch(
        new Request(
          `http://localhost/api/tenants/ws-admit/projects/${id}/conversation`,
        ),
      );
      const [message] = (
        (await conversation.json()) as { messages: { text: string }[] }
      ).messages;
      expect(message?.text).toStartWith(WORDING.imported);
      expect(message?.text).toEndWith("Add a dark mode.");
      await until(
        async () =>
          !(
            await Bun.file(
              join(path, DOCUMENTS_DIRECTORY, "project.json"),
            ).text()
          ).includes('"approved": true'),
      );
    }
    expect(
      (await textsIn(documents))["planning/approval_package/index.html"],
    ).toBe("<h1>Slides</h1>");
  });

  const firstMessage = async (projectId: string) => {
    const answer = await requestOn(projectId, "GET", "/conversation");
    const { messages } = (await answer.json()) as {
      messages: { text: string }[];
    };
    return messages[0]?.text ?? "";
  };

  const readView = async (projectId: string) =>
    ProjectView.assert(await (await requestOn(projectId, "GET")).json());
  /** A project that published to a server, which deleting it would leave online. */
  const createPublished = async () => {
    const sessions = openedSessions();
    const { projectId } = await createNew("Shop");
    const session = sessions[0];
    if (session === undefined) throw new Error("the project did not open");
    const release = (url: string) =>
      session.project.record({
        type: "values.saved",
        values: {
          "publish.release": {
            target: "server",
            url,
            version: 1,
            at: "2026-01-01T00:00:00.000Z",
          },
        },
      });
    await release("https://shop.test");
    return { projectId, session, release };
  };

  test("a project's read says its folder from ~", async () => {
    const { projectId } = await createNew("Shop");
    expect((await readView(projectId)).appFolder?.shortPath).toBe(
      "~/Builder/shop",
    );
  });

  test("what blocks deleting a project is told only to who may change it", async () => {
    const { projectId } = await createPublished();
    const [blocker] = (await readView(projectId)).removal.blockers;
    expect(blocker?.statement).toContain("https://shop.test");
    spies.push(spyOn(authModule, "mayChange").mockReturnValue(false));
    expect((await readView(projectId)).removal.blockers).toEqual([]);
  });

  test("a project is deleted only past the blockers the person was shown", async () => {
    const { projectId, release } = await createPublished();
    const keysOf = (blockers: readonly { key: string }[]) =>
      blockers.map(({ key }) => key);
    const shown = keysOf((await readView(projectId)).removal.blockers);
    await release("https://moved.test");

    const refused = await deleteProject(projectId, shown);
    expect(refused.status).toBe(409);
    const { code, blockers } = (await refused.json()) as {
      code: string;
      blockers: { key: string; statement: string }[];
    };
    expect(code).toBe("removal_changed");
    expect(blockers[0]?.statement).toContain("https://moved.test");
    expect(recordOf(projectId)).toBeDefined();

    expect((await deleteProject(projectId, keysOf(blockers))).status).toBe(200);
    expect(recordOf(projectId)).toBeUndefined();
  });

  test("a project is not deleted while an agent works, and is once archiving stopped it", async () => {
    const sessions = openedSessions();
    const { projectId } = await createNew("Shop");
    await sessions[0]?.project.record({
      type: "run.started",
      run: {
        runId: "r1",
        plugin: "presenter",
        action: "present",
        workflow: "presenter",
        role: "presenter",
      },
    });
    const refused = await deleteProject(projectId);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "work_running" });
    await requestOn(projectId, "POST", "/archive");
    expect((await deleteProject(projectId)).status).toBe(200);
  });

  test("a deleted project's folder is found and imported again, its documents as they last were", async () => {
    const own = join(root, "own");
    await place(join(own, "index.html"), "<p>Hi</p>");
    const sessions = openedSessions();
    const { projectId } = await create(own);
    await sessions[0]?.project.file({
      kind: "problem_brief",
      title: "Brief",
      content: "# Brief",
    });
    await requestOn(projectId, "POST", "/archive");
    // As when a branch without the documents was checked out since.
    await rm(join(own, DOCUMENTS_DIRECTORY), { recursive: true });

    expect((await deleteProject(projectId)).status).toBe(200);
    expect(recordOf(projectId)).toBeUndefined();
    const { body } = await inspect({ path: own });
    expect(body).toMatchObject({ project: true, files: true });
    expect(body).not.toHaveProperty("refused");
    const imported = await importFolder(own);
    expect(imported.status).toBe(200);
    const brief = sessions.at(-1)?.project.artifact("problem_brief");
    expect(
      (brief && (await sessions.at(-1)?.project.content(brief)))?.content,
    ).toBe("# Brief");
  });

  test("a project is not deleted while its documents can't be left in its folder", async () => {
    const own = join(root, "own");
    const { projectId } = await create(own);
    await requestOn(projectId, "POST", "/archive");
    await rm(join(own, DOCUMENTS_DIRECTORY), { recursive: true });
    await place(join(own, DOCUMENTS_DIRECTORY, "notes.md"), "mine");
    const refused = await deleteProject(projectId);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      code: "documents_not_written",
    });
    expect(recordOf(projectId)).toBeDefined();
    await rm(own, { recursive: true });
    expect((await deleteProject(projectId)).status).toBe(200);
    expect(existsSync(own)).toBe(false);
  });

  test("a folder with code and neither brief nor requirements is imported as code that already exists", async () => {
    const own = join(root, "own");
    const documents = join(own, DOCUMENTS_DIRECTORY, "project.json");
    await place(documents, PROJECT_JSON);
    const empty = await importFolder(own);
    expect(await firstMessage(empty.body.projectId ?? "")).toStartWith(
      WORDING.imported,
    );
    await deleteProject(empty.body.projectId ?? "");
    await place(join(own, "index.html"), "<p>Hi</p>");
    const withCode = await importFolder(own);
    const opening = await firstMessage(withCode.body.projectId ?? "");
    expect(opening).toStartWith(WORDING.existingCode);
    expect(opening).toEndWith("Add a dark mode.");
  });

  test("names the project that has a folder, the one in that very folder first", async () => {
    const own = join(root, "own");
    const sub = join(own, "sub");
    await mkdir(sub);
    await symlink(root, join(root, "link"));
    workingIn(sub, "active");
    const nested = store.state.projects[0]?.projectId;
    const holder = async (path: string) =>
      ((await inspect({ path })).body as { holder?: object }).holder;
    expect(await holder(own)).toEqual({
      projectId: nested,
      title: "Other",
      archived: false,
      relation: "inside",
    });
    await mkdir(join(sub, "deeper"));
    expect(await holder(join(sub, "deeper"))).toMatchObject({
      projectId: nested,
      relation: "contains",
    });
    workingIn(own, "archived");
    expect(await holder(join(root, "link", "own"))).toEqual({
      projectId: store.state.projects[1]?.projectId,
      title: "Other",
      archived: true,
      relation: "same",
    });
    for (const record of store.state.projects) record.tenantId = "ws-other";
    expect(await holder(own)).toBeUndefined();
  });

  test("imports nothing from a folder without a project file, or one it refuses", async () => {
    const own = join(root, "own");
    expect(await importFolder(own)).toMatchObject({
      status: 409,
      body: { code: "project_file_missing" },
    });
    await place(join(own, DOCUMENTS_DIRECTORY, "notes.md"), "mine");
    expect(await importFolder(own)).toMatchObject({
      status: 409,
      body: { code: "not_builders", found: DOCUMENTS_DIRECTORY },
    });
    expect(store.state.projects).toEqual([]);
    expect(await textsIn(own)).toEqual({
      [`${DOCUMENTS_DIRECTORY}/notes.md`]: "mine",
    });
  });

  test.each([
    ["none", undefined, "none"],
    ["none", "sandbox", "sandbox"],
  ] as const)(
    "with %s as the saved default and %p chosen, a new project starts as %s",
    async (saved, isolation, started) => {
      defaultIsolation = saved;
      const chosen = isolation ? { isolation } : {};
      for (const folder of [{ path: join(root, "own") }, {}]) {
        expect((await inspect(folder)).body).toMatchObject({
          isolation: saved,
        });
        const { projectId } = await mutate("create_project", {
          title: "Mode",
          appFolder: { ...folder, ...chosen },
        });
        expect(recordOf(projectId)?.appFolder).toEqual({
          path: folder.path ?? join(projectsFolder, "mode"),
          isolation: started,
        });
      }
    },
  );

  test("switches a mode only in a folder project, on a server that takes folders", async () => {
    const { projectId } = await create(join(root, "own"));
    const switched = (id = projectId) =>
      mutate("set_isolation", { isolation: "none" }, id);
    expect((await switched()).status).toBe(200);
    expect(recordOf(projectId)?.appFolder?.isolation).toBe("none");

    spies.push(spyOn(localSession, "isSingleUserMode").mockReturnValue(false));
    const stored = await createNew("Stored");
    expect(await switched(stored.projectId)).toMatchObject({
      status: 409,
      body: { code: "unsupported_server" },
    });
    spies.push(spyOn(localSession, "isSingleUserMode").mockReturnValue(true));
    expect(await switched(stored.projectId)).toMatchObject({
      status: 409,
      body: { code: "app_folder_missing" },
    });
    expect(recordOf(stored.projectId)?.appFolder).toBeUndefined();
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

  test("says of a folder what it is and whether it holds a .git, a project file and files, and changes nothing", async () => {
    await place(join(root, "own", ".inputs", ".gitignore"), BOOKKEEPING_MARK);
    await place(join(root, "own", ".inputs", "old", "brief.md"), "# Old");
    await symlink(join(root, "own"), join(root, "link"));
    const contents = () =>
      Array.fromAsync(
        new Bun.Glob("**").scan({ cwd: root, dot: true, onlyFiles: false }),
      );
    for (const [git, project, files] of [
      [false, false, false],
      [true, false, false],
      [true, true, false],
      [true, true, true],
    ] as const) {
      if (git) await mkdir(join(root, "own", ".git"), { recursive: true });
      if (project)
        await place(
          join(root, "own", DOCUMENTS_DIRECTORY, "project.json"),
          PROJECT_JSON,
        );
      if (files) await place(join(root, "own", "index.html"), "<p>Hi</p>");
      const before = await contents();
      expect(await inspect({ path: join(root, "link") })).toEqual({
        status: 200,
        body: {
          path: join(root, "own"),
          git,
          project,
          files,
          isolation: "sandbox",
        },
      });
      expect(await inspect({})).toEqual({
        status: 200,
        body: {
          path: "~/Builder",
          git: false,
          project: false,
          files: false,
          isolation: "sandbox",
        },
      });
      expect(await contents()).toEqual(before);
    }
  });

  test("gives a new version a folder of its own, and takes a chosen one only at creation", async () => {
    const { projectId } = await create(join(root, "own"));
    const version = await mutate("version_project", {
      title: "Folder, again",
      sourceProjectId: projectId,
    });
    expect(version.status).toBe(200);
    expect(recordOf(version.projectId)?.appFolder).toEqual({
      path: join(projectsFolder, "folder-again"),
      isolation: "sandbox",
    });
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

  test.each([
    ["My Habit Tracker!", "my-habit-tracker"],
    ["Привет, мир 2", "привет-мир-2"],
    ["आदत ट्रैकर", "आदत-ट्रैकर"],
    ["❤️ Habits", "habits"],
    ["?!…", "project"],
    ["../x", "x"],
    [`${"a".repeat(47)}𠀀b`, `${"a".repeat(47)}𠀀`],
    [`${"a".repeat(47)} b`, "a".repeat(47)],
  ])("names the folder of a new project %p", async (title, name) => {
    const { status, path } = await createNew(title);
    expect(status).toBe(200);
    expect(path).toBe(join(projectsFolder, name));
    expect(await realpath(path ?? "")).toBe(join(projectsFolder, name));
  });

  test("makes a folder of its own for each project, never taking one that is there or was", async () => {
    await place(join(projectsFolder, "taken", "keep.txt"), "mine");
    await symlink(join(root, "gone"), join(projectsFolder, "taken-2"));
    workingIn(join(projectsFolder, "taken-3"), "active");
    const made = [];
    for (const title of ["Taken", "TAKEN", "Other"])
      made.push((await createNew(title)).path);
    expect(made).toEqual(
      ["taken-4", "taken-5", "other"].map((name) => join(projectsFolder, name)),
    );
    expect(await readdir(join(projectsFolder, "taken"))).toEqual(["keep.txt"]);
    expect(existsSync(join(projectsFolder, "taken-3"))).toBe(false);
  });

  test("makes one project of two requests with one id", async () => {
    const both = await Promise.all(
      [1, 2].map(() =>
        mutate("create_project", { title: "Twice" }, "proj-twice"),
      ),
    );
    expect(both.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(await readdir(projectsFolder)).toEqual(["twice"]);
  });

  const answering = (name: string | undefined) => {
    const spy = spyOn(aiModule, "completeText").mockResolvedValue(name);
    spies.push(spy);
    return spy;
  };

  test.each([
    ["the prompt", "problemStatement"],
    ["a prompt that goes later with files", "nameFrom"],
  ])(
    "names a project and its folder from %s with the Low model",
    async (_label, field) => {
      const answer = answering('"Run Club"');
      const tell = spyOn(Session.prototype, "tell");
      spies.push(tell);
      const prompt = "I want to build an app\nfor my running club";
      const { status, projectId } = await mutate("create_project", {
        [field]: prompt,
      });
      expect(status).toBe(200);
      expect(recordOf(projectId)).toMatchObject({
        title: "Run Club",
        appFolder: { path: join(projectsFolder, "run-club") },
      });
      const [model, asked] = answer.mock.calls[0] ?? [];
      expect(model).toBe(LOW_MODEL);
      expect(asked?.text).toBe(prompt);
      expect(tell).toHaveBeenCalledTimes(field === "nameFrom" ? 0 : 1);
    },
  );

  test("the coordinator can name a New Project once, and never one that has a name", async () => {
    answering(undefined);
    const sessions = openedSessions();
    const setTitle = (index: number) => {
      const session = sessions[index];
      return (
        session &&
        coordinatorTools(session).find((tool) => tool.name === "set_title")
      );
    };
    const { projectId } = await mutate("create_project", {
      nameFrom: "Track my plants\nand water them",
    });
    const prompted = join(projectsFolder, "track-my-plants-and-water-them");
    expect(recordOf(projectId)?.appFolder?.path).toBe(prompted);
    const offered = setTitle(0);
    const call = { cwd: root, signal: new AbortController().signal };
    const session = sessions[0];
    if (!session) throw new Error("The project did not open.");
    const message = spyOn(session.project, "message").mockResolvedValue({
      seq: 1,
      at: "",
    });
    spies.push(message);
    const told = async () => {
      await session.tell("Go on");
      return message.mock.lastCall?.[1];
    };
    expect(await told()).toContain("\nTitle: none yet.");
    expect(await told()).toStartWith("Title: none yet.");
    const heard: Heard[] = [];
    sessions[0]?.project.subscribe((event) => heard.push(event));
    expect(await offered?.run({ title: "Run Club" }, call)).toMatchObject({
      data: { title: "Run Club" },
    });
    // Its empty folder takes the name too.
    const named = join(projectsFolder, "run-club");
    expect(recordOf(projectId)).toMatchObject({
      title: "Run Club",
      appFolder: { path: named },
    });
    expect(existsSync(prompted)).toBe(false);
    expect(setTitle(0)).toBeUndefined();
    expect(await told()).toContain('\nTitle: "Run Club"\n');
    expect(await told()).toBe("");
    await Bun.sleep(0);
    expect(heard).toContainEqual({ run: { type: "project.changed" } });

    await mutate("rename_project", { title: "New Project" }, projectId);
    expect(await offered?.run({ title: "Other" }, call)).toMatchObject({
      isError: true,
    });
    expect(recordOf(projectId)?.title).toBe("New Project");
    await mutate("rename_project", { title: "Runs\n## Rules" }, projectId);
    expect(await told()).toContain('\nTitle: "Runs ## Rules"\n');
    expect(recordOf(projectId)?.appFolder?.path).toBe(named);
    await createNew("Named");
    expect(setTitle(1)).toBeUndefined();
  });

  test("a folder that holds files keeps its name when its project gets one", async () => {
    answering(undefined);
    const { projectId } = await mutate("create_project", { nameFrom: "hi" });
    const path = join(projectsFolder, "hi");
    await writeFile(join(path, "notes.txt"), "Mondays");
    await mutate("rename_project", { title: "Run Club" }, projectId);
    expect(recordOf(projectId)).toMatchObject({
      title: "Run Club",
      appFolder: { path },
    });
    expect((await readdir(projectsFolder)).includes("run-club")).toBe(false);
  });

  test("a folder of the person's names its project, and a title that is given stays", async () => {
    const answer = answering("Run Club");
    const path = join(root, "habit-tracker");
    await mkdir(path);
    const opened = await mutate("create_project", {
      problemStatement: "Add a dark mode",
      appFolder: { path },
    });
    expect(recordOf(opened.projectId)?.title).toBe("Habit tracker");
    const { projectId } = await createNew("Mine");
    expect(recordOf(projectId)?.title).toBe("Mine");
    expect(answer).not.toHaveBeenCalled();
  });

  test("two requests with one id make one project while it is being named", async () => {
    answering("Run Club");
    spies.push(spyOn(localSession, "isSingleUserMode").mockReturnValue(false));
    const both = await Promise.all(
      [1, 2].map(() =>
        mutate("create_project", { nameFrom: "Go" }, "proj-named-twice"),
      ),
    );
    expect(both.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
  });

  test("keeps the app in the server's storage where folders are not taken", async () => {
    spies.push(spyOn(localSession, "isSingleUserMode").mockReturnValue(false));
    const { status, path } = await createNew("Stored");
    expect(status).toBe(200);
    expect(path).toBeUndefined();
    expect(existsSync(projectsFolder)).toBe(false);
  });

  const PROJECTS_FOLDERS: readonly (readonly [
    string,
    string,
    () => Promise<string>,
  ])[] = [
    ["a relative path", "missing", async () => "Builder"],
    [
      "one whose parent is missing",
      "missing",
      async () => join(root, "home", "gone", "Builder"),
    ],
    [
      "a link to a folder that is gone",
      "missing",
      async () => {
        await symlink(join(root, "home", "gone"), projectsFolder);
        return projectsFolder;
      },
    ],
    [
      "a file",
      "not_directory",
      async () => {
        await place(projectsFolder, "x");
        return projectsFolder;
      },
    ],
    [
      "one outside the home folder",
      "outside_home",
      async () => join(root, "elsewhere", "Builder"),
    ],
    ["the home folder", "outside_home", async () => join(root, "home")],
    [
      "one inside the home folder that links outside it",
      "outside_home",
      async () => {
        await symlink(join(root, "elsewhere"), projectsFolder);
        return projectsFolder;
      },
    ],
    [
      "one inside the server's data",
      "overlaps_data",
      async () => {
        await rename(dataDirectory, join(root, "home", "data"));
        await symlink(join(root, "home", "data"), dataDirectory);
        return join(root, "home", "data", "Builder");
      },
    ],
    [
      "one that holds the server's data",
      "overlaps_data",
      async () => {
        await mkdir(projectsFolder);
        await rename(dataDirectory, join(projectsFolder, "data"));
        await symlink(join(projectsFolder, "data"), dataDirectory);
        return projectsFolder;
      },
    ],
    [
      "one inside a project's folder",
      "overlaps_project",
      async () => {
        await mkdir(join(root, "home", "app"));
        workingIn(join(root, "home", "app"), "active");
        return join(root, "home", "app", "Builder");
      },
    ],
  ];
  const everything = () =>
    Array.fromAsync(
      new Bun.Glob("home/**").scan({ cwd: root, dot: true, onlyFiles: false }),
    );

  test.each(PROJECTS_FOLDERS)(
    "refuses as the projects folder %s: %s, and makes nothing",
    async (_label, code, arrange) => {
      projectsFolder = await arrange();
      const before = await everything();
      expect(await inspect({})).toMatchObject({
        status: 200,
        body: { refused: code },
      });
      expect(await createNew("Refused")).toMatchObject({
        status: 409,
        body: { code },
        path: undefined,
      });
      expect(await everything()).toEqual(before);
    },
  );

  test.each([
    ["with git's tools", ["/bin/echo", "/"], true],
    ["when the tools' probe fails", ["/usr/bin/false"], false],
    ["when the tools are not where it says", ["/bin/echo", "/gone"], false],
    ["when there is no probe", ["/gone"], false],
  ])(
    "%s (%p), a new folder is a repository without a commit: %p",
    async (_label, probe, repository) => {
      toolsProbe = probe;
      const elsewhere = join(root, "elsewhere", ".git");
      process.env["GIT_DIR"] = elsewhere;
      process.env["DEVELOPER_DIR"] = "/gone";
      try {
        const { status, path = "" } = await createNew("Repository");
        expect(status).toBe(200);
        expect(existsSync(join(path, ".git", "HEAD"))).toBe(repository);
        expect(existsSync(elsewhere)).toBe(false);
        const branches = await readdir(
          join(path, ".git", "refs", "heads"),
        ).catch(() => []);
        expect(branches).toEqual([]);
      } finally {
        delete process.env["GIT_DIR"];
        delete process.env["DEVELOPER_DIR"];
      }
    },
  );

  const importApp = async (bundle: {
    files: Record<string, string>;
    binary?: Record<string, string>;
  }) => {
    const response = await router.fetch(
      new Request("http://localhost/api/tenants/ws-admit/projects/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          format: "corbits-builder.project",
          version: 1,
          title: "Imported",
          documents: [
            {
              kind: "app",
              title: "App",
              content: JSON.stringify(bundle),
              approved: false,
            },
          ],
        }),
      }),
    );
    expect(response.status).toBe(200);
    const { projectId } = (await response.json()) as { projectId: string };
    return { projectId, path: recordOf(projectId)?.appFolder?.path ?? "" };
  };

  test("puts an imported app into the new folder, and nothing of git's or Builder's", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
    const planted = [
      ".git/hooks/x",
      ".GIT/config",
      "x/.git/config",
      ".Inputs/y",
      "./.inputs/y",
      ".ſkills/x/SKILL.md",
      "builder-documents/z",
      "Builder-documentſ/y",
    ];
    const { path } = await importApp({
      files: {
        "index.html": "<p>Hi</p>",
        ...Object.fromEntries(planted.map((name) => [name, "planted"])),
      },
      binary: { "img/logo.png": Buffer.from(png).toString("base64") },
    });
    expect(path).toBe(join(projectsFolder, "imported"));
    expect(await Bun.file(join(path, "index.html")).text()).toBe("<p>Hi</p>");
    expect(await Bun.file(join(path, "img", "logo.png")).bytes()).toEqual(png);
    for (const name of [
      ".git",
      "x/.git",
      ".inputs",
      ".skills",
      DOCUMENTS_DIRECTORY,
    ]) {
      const files = await Array.fromAsync(
        new Bun.Glob("**").scan({ cwd: join(path, name), dot: true }),
      ).catch(() => []);
      for (const file of files)
        expect(await Bun.file(join(path, name, file)).text()).not.toBe(
          "planted",
        );
    }
  });

  test("restores the imported app only when its project first opens", async () => {
    // Another request opens the project the moment it exists.
    const base = "http://localhost/api/tenants/ws-admit/projects";
    let other: Promise<Response> | undefined;
    store.save = async () => {
      const { projectId } = store.state.projects.at(-1) ?? {};
      other ??= Promise.resolve(
        router.fetch(new Request(`${base}/${projectId ?? ""}/plan`)),
      );
      await Bun.sleep(1);
    };
    const { projectId, path } = await importApp({
      files: { "index.html": "<p>Hi</p>" },
    });
    expect((await other)?.status).toBe(200);
    expect(await Bun.file(join(path, "index.html")).text()).toBe("<p>Hi</p>");
    const read = async (route: string) =>
      (await router.fetch(new Request(`${base}/${projectId}${route}`))).json();
    expect(await read("/app/versions")).toMatchObject({
      versions: [{ version: 1 }],
    });

    await rm(join(path, "index.html"));
    for (const change of ["archive", "restore"])
      await router.fetch(
        new Request(`${base}/${projectId}/${change}`, { method: "POST" }),
      );
    await read("/plan");
    expect(existsSync(join(path, "index.html"))).toBe(false);
  });
});
