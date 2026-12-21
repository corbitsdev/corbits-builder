import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import type { Model } from "@corbits-builder/ai";
import * as targetModule from "@corbits-builder/isolation/target";
import type { TargetOptions } from "@corbits-builder/isolation/target";
import * as targetsModule from "@corbits-builder/isolation/targets";
import * as authModule from "../auth/auth.ts";
import * as localSession from "../auth/local-session.ts";
import { Router } from "../auth/router.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import type { SessionOptions } from "./shared.ts";
import { acceptsAppFolder, projectRoot } from "./app-folder.ts";
import { hydrateAppFolder } from "./inputs.ts";
import { makeStubTarget } from "./session-mbt-harness.ts";
import { Projects } from "./projects.ts";
import { Session } from "./session.ts";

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
        ".inputs/x.md",
      ],
      false,
    ],
    ["a secret the app listing leaves out", [".env"], true],
    ["a file named like Builder's folder", [".scratch"], true],
    ["the person's code", ["src/main.swift"], true],
  ])("holding %s holds an app: %p", async (_label, paths, holds) => {
    for (const path of paths) {
      await mkdir(join(folder, path, ".."), { recursive: true });
      await writeFile(join(folder, path), "x");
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
      expect(await readdir(folder)).toEqual([]);

      expect((await call("", { method: "DELETE" })).status).toBe(200);
      expect(existsSync(projectRoot(dataDirectory, "proj-folder"))).toBe(false);
      expect(existsSync(folder)).toBe(true);
    } finally {
      await projects.stop();
    }
  });
});

describe("what a sandbox reads but never changes", () => {
  let dataDirectory: string;
  let folder: string;
  let forwarder: Forwarder;
  let made: TargetOptions[];
  const spies: { mockRestore(): void }[] = [];
  const sessions: Session[] = [];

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
    appFolder: SessionOptions["appFolder"],
  ): Promise<Session> => {
    const session = await Session.open("proj-reach", {
      dataDirectory,
      model: TEST_MODEL,
      access: TEST_ACCESS,
      tenantId: "ws-reach",
      forwarder,
      coreDbPath: ":memory:",
      ...(appFolder ? { appFolder } : {}),
    });
    sessions.push(session);
    return session;
  };

  const readableOf = async (
    session: Session,
    workspace: "app" | "own",
  ): Promise<readonly string[]> => {
    const { close } = await session.sandbox(
      join(dataDirectory, "runs", "r"),
      [],
      workspace === "app" ? session.appFolder : undefined,
    );
    await close();
    return made.at(-1)?.readable ?? [];
  };

  test.each([
    ["a folder of the person's", true],
    ["a folder Builder owns", false],
  ])("in %s", async (_label, inPlace) => {
    const session = await openIn(inPlace ? { path: () => folder } : undefined);
    const git = join(session.appFolder, ".git");
    const coordinator = made.at(-1)?.readable ?? [];
    expect(coordinator.includes(git)).toBe(inPlace);
    expect(coordinator).toContain(session.appFolder);
    expect((await readableOf(session, "app")).includes(git)).toBe(inPlace);
    expect(await readableOf(session, "own")).not.toContain(git);
  });

  test("the preview of a folder of the person's reads its .git and never changes it", async () => {
    const session = await openIn({ path: () => folder });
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
    expect(previewed.map((options) => options.readable)).toEqual([
      [join(folder, ".git")],
    ]);
  });
});
