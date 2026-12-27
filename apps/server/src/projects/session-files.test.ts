import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { clearInputsCache } from "./inputs.ts";
import { FILE_KIND } from "./project.ts";
import { saveCommand } from "./session-files.ts";
import type { Session } from "./session.ts";
import { openTestSession } from "./session-mbt-harness.ts";

const tempDirs: string[] = [];
let forwarder: Forwarder;

beforeAll(async () => {
  await migrate();
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    clearInputsCache(dir);
    await rm(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  forwarder.stop();
});

describe("saveCommand folder handling for document kinds", () => {
  test("refuses saving a folder for document kinds like user_manual without filing an empty artifact", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-save-folder-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-save-folder-doc",
      dataDirectory,
      forwarder,
    });
    try {
      const cwd = session.coordinatorWorkspace;
      const docsDir = join(cwd, "docs");
      const manualFile = join(docsDir, "USER-MANUAL.md");
      await mkdir(docsDir, { recursive: true });
      await writeFile(manualFile, "# User Manual\n\nClick Start to begin.\n");

      const manualFolderResult = await saveCommand(
        session,
        {
          operation: "save",
          path: docsDir,
          kind: "user_manual",
        },
        cwd,
      );
      expect(manualFolderResult.isError).toBe(true);
      expect(manualFolderResult.content).toContain("app/docs/USER-MANUAL.md");
      expect(session.project.artifact("user_manual")).toBeUndefined();

      const prdDir = join(cwd, "prd-dir");
      await mkdir(prdDir, { recursive: true });
      await writeFile(join(prdDir, "document.md"), "# Product Requirements\n");
      const prdFolderResult = await saveCommand(
        session,
        {
          operation: "save",
          path: prdDir,
          kind: "product_requirements",
        },
        cwd,
      );
      expect(prdFolderResult.isError).toBe(true);
      expect(prdFolderResult.content).toContain("Markdown file, not a folder");
      expect(session.project.artifact("product_requirements")).toBeUndefined();

      const manualFileResult = await saveCommand(
        session,
        {
          operation: "save",
          path: manualFile,
          kind: "user_manual",
        },
        cwd,
      );
      expect(manualFileResult.isError).toBeUndefined();
      const savedManual = session.project.artifact("user_manual");
      expect(savedManual?.versions).toHaveLength(1);
      expect(savedManual?.versions[0]?.files).toBeUndefined();
      const read =
        savedManual !== undefined
          ? await session.project.content(savedManual)
          : undefined;
      expect(read?.content).toContain("Click Start to begin.");

      const genericFolder = join(cwd, "exports");
      await mkdir(genericFolder, { recursive: true });
      await writeFile(join(genericFolder, "notes.txt"), "hello");
      const genericResult = await saveCommand(
        session,
        {
          operation: "save",
          path: genericFolder,
        },
        cwd,
      );
      expect(genericResult.isError).toBeUndefined();
      expect(session.project.artifact(FILE_KIND)).toBeDefined();
    } finally {
      await session.close();
    }
  });

  test("prints the stored title when the same content is saved under a new title", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-save-title-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-save-title",
      dataDirectory,
      forwarder,
    });
    try {
      const cwd = session.coordinatorWorkspace;
      await mkdir(cwd, { recursive: true });
      const file = join(cwd, "brief.md");
      await writeFile(file, "# Brief\n\nSame body.\n");

      await saveCommand(
        session,
        { operation: "save", path: file, kind: "user_manual", title: "Old" },
        cwd,
      );
      const renamed = await saveCommand(
        session,
        { operation: "save", path: file, kind: "user_manual", title: "New" },
        cwd,
      );

      expect(renamed.content).toContain('"New"');
      expect(session.project.artifact("user_manual")?.title).toBe("New");
    } finally {
      await session.close();
    }
  });

  test("bumps preview revision when saving the app folder and not for empty app or non-app folders", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-save-app-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-save-app-bump",
      dataDirectory,
      forwarder,
    });
    const bumpSpy = spyOn(session.preview, "bumpRevision");
    try {
      const cwd = session.coordinatorWorkspace;
      await mkdir(cwd, { recursive: true });
      await mkdir(session.appFolder, { recursive: true });
      const appLink = join(cwd, "app");
      await symlink(session.appFolder, appLink);

      const emptyResult = await saveCommand(
        session,
        { operation: "save", path: appLink },
        cwd,
      );
      expect(emptyResult.isError).toBe(true);
      expect(emptyResult.content).toContain("app folder is empty");
      expect(bumpSpy).toHaveBeenCalledTimes(0);

      await writeFile(join(session.appFolder, "index.html"), "<h1>v1</h1>");
      const savedApp = await saveCommand(
        session,
        { operation: "save", path: appLink },
        cwd,
      );
      expect(savedApp.isError).toBeUndefined();
      expect(bumpSpy).toHaveBeenCalledTimes(1);

      const notesDir = join(cwd, "notes");
      await mkdir(notesDir, { recursive: true });
      await writeFile(join(notesDir, "readme.txt"), "hello");
      const savedNotes = await saveCommand(
        session,
        { operation: "save", path: notesDir },
        cwd,
      );
      expect(savedNotes.isError).toBeUndefined();
      expect(bumpSpy).toHaveBeenCalledTimes(1);
    } finally {
      bumpSpy.mockRestore();
      await session.close();
    }
  });

  test("a wrong stack.run keeps the prior run and the other values, and null clears it", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-save-run-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-save-run",
      dataDirectory,
      forwarder,
    });
    try {
      const cwd = session.coordinatorWorkspace;
      const path = join(cwd, "notes.md");
      const values = join(cwd, "values.json");
      await mkdir(cwd, { recursive: true });
      await writeFile(path, "# Notes\n");
      const saveRun = async (run: unknown) => {
        await writeFile(
          values,
          JSON.stringify({ "stack.run": run, "stack.language": "Swift" }),
        );
        return saveCommand(session, { operation: "save", path, values }, cwd);
      };
      const stored = () => session.project.data.values["stack.run"];
      const run = { command: "bun dev", port: "PORT" };

      await saveRun(run);
      expect(stored()).toEqual({ ...run, extraPorts: [] });
      await session.project.record({
        type: "values.saved",
        values: { "stack.language": null },
      });
      const blank = await saveRun({ ...run, waitFor: "" });
      expect(blank.isError).toBe(true);
      expect(blank.content).toMatch(/Not saved: stack\.run .*waitFor/);
      expect(session.project.data.values["stack.language"]).toBe("Swift");
      expect(stored()).toEqual({ ...run, extraPorts: [] });
      expect((await saveRun(null)).isError).toBeUndefined();
      expect(stored() ?? null).toBeNull();
    } finally {
      await session.close();
    }
  });
});

describe("clearing values that only the person may set", () => {
  const AT = "2026-12-23T10:00:00.000Z";
  const GO_AHEAD = { plan: "publish-to-server", at: AT };
  const RELEASE = {
    target: "server",
    url: "https://shop.test",
    version: 1,
    at: AT,
  };

  const REFUSED = "can only be recorded by a person's decision on screen";

  /** A project holding values, and a save of what an agent running `plugin action` recorded. */
  const projectWith = async (
    projectId: string,
    values: Record<string, unknown>,
  ) => {
    const dataDirectory = await realpath(
      await mkdtemp(join(tmpdir(), "builder-save-clear-")),
    );
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId,
      dataDirectory,
      forwarder,
    });
    await session.project.record({ type: "values.saved", values });
    return { session, save: (runId: string) => saveFrom(session, runId) };
  };
  const startRun = async (
    session: Session,
    runId: string,
    plugin: string,
    recorded: Record<string, unknown>,
  ) => {
    await session.project.record({
      type: "run.started",
      run: { runId, plugin, action: "remove", workflow: plugin, role: plugin },
    });
    const run = session.project.data.runs.find((each) => each.runId === runId);
    if (run === undefined) throw new Error("the run was not recorded");
    const workspace = session.workspaceOf(run);
    await mkdir(join(workspace, "out"), { recursive: true });
    await writeFile(join(workspace, "out", "document.md"), "# Taken down\n");
    await writeFile(
      join(workspace, "out", "values.json"),
      JSON.stringify(recorded),
    );
    await mkdir(join(session.coordinatorWorkspace, "agents"), {
      recursive: true,
    });
    await symlink(
      workspace,
      join(session.coordinatorWorkspace, "agents", runId),
    );
  };
  const saveFrom = async (session: Session, folder: string) => {
    const out = join(session.coordinatorWorkspace, folder, "out");
    const { content } = await saveCommand(
      session,
      {
        operation: "save",
        path: join(out, "document.md"),
        kind: "taken_down",
        values: join(out, "values.json"),
      },
      session.coordinatorWorkspace,
    );
    return content;
  };

  test("a take-down's cleared release is saved, and leaves a go-ahead to publish in place", async () => {
    const { session, save } = await projectWith("proj-clear-release", {
      "publish.release": RELEASE,
      "publish.go-ahead": GO_AHEAD,
    });
    try {
      await startRun(session, "r1", "server", { "publish.release": null });
      expect(await save("agents/r1")).toContain(
        "Saved the values publish.release.",
      );
      expect(session.project.data.values["publish.release"]).toBeNull();
      expect(session.project.data.values["publish.go-ahead"]).toEqual(GO_AHEAD);
    } finally {
      await session.close();
    }
  });

  test("the coordinator's own values file cannot clear a release", async () => {
    const { session, save } = await projectWith("proj-keep-release", {
      "publish.release": RELEASE,
    });
    try {
      const own = join(session.coordinatorWorkspace, "own", "out");
      await mkdir(own, { recursive: true });
      await writeFile(join(own, "document.md"), "# Mine\n");
      await writeFile(
        join(own, "values.json"),
        JSON.stringify({ "publish.release": null }),
      );
      expect(await save("own")).toContain(REFUSED);
      expect(session.project.data.values["publish.release"]).toEqual(RELEASE);
    } finally {
      await session.close();
    }
  });

  test("a value only the person sets is cleared from the file of a run that writes it, and from no other", async () => {
    const choice = { size: "s-1vcpu-1gb" };
    const { session, save } = await projectWith("proj-clear-choice", {
      "digitalocean.choice": choice,
    });
    const stored = () => session.project.data.values["digitalocean.choice"];
    const cleared = { "digitalocean.choice": null };
    try {
      const own = join(session.coordinatorWorkspace, "own", "out");
      await mkdir(own, { recursive: true });
      await writeFile(join(own, "document.md"), "# Mine\n");
      await writeFile(join(own, "values.json"), JSON.stringify(cleared));
      expect(await save("own")).toContain(REFUSED);
      await startRun(session, "r1", "server", cleared);
      expect(await save("agents/r1")).toContain(REFUSED);
      expect(stored()).toEqual(choice);

      await startRun(session, "r2", "digitalocean", cleared);
      expect(await save("agents/r2")).toContain(
        "Saved the values digitalocean.choice.",
      );
      expect(stored()).toBeNull();
    } finally {
      await session.close();
    }
  });
});
