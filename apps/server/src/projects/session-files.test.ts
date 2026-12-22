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
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCall } from "@corbits-builder/isolation/host";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { clearInputsCache, seed } from "./inputs.ts";
import { designFacts, folderKey } from "./files.ts";
import { FILE_KIND } from "./project.ts";
import { saveCommand } from "./session-files.ts";
import { openTestSession } from "./session-mbt-harness.ts";
import { Session } from "./session.ts";
import { need } from "./shared.ts";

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

  test("validates stack.run, keeps the prior run on a schema error, and clears it with null", async () => {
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
        await writeFile(values, JSON.stringify({ "stack.run": run }));
        return saveCommand(session, { operation: "save", path, values }, cwd);
      };
      const stored = () => session.project.data.values["stack.run"];
      const run = { command: "bun dev", port: "PORT" };

      await saveRun(run);
      expect(stored()).toEqual({ ...run, extraPorts: [] });
      const blank = await saveRun({ ...run, waitFor: "" });
      expect(blank.isError).toBe(true);
      expect(blank.content).toMatch(/not its values: stack\.run .*waitFor/);
      expect(stored()).toEqual({ ...run, extraPorts: [] });
      expect((await saveRun(null)).isError).toBeUndefined();
      expect(stored() ?? null).toBeNull();
    } finally {
      await session.close();
    }
  });

  test("keeps the project's form factor and hands it to the designer's workspace", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-save-form-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId: "proj-save-form-factor",
      dataDirectory,
      forwarder,
    });
    try {
      const cwd = session.coordinatorWorkspace;
      const path = join(cwd, "notes.md");
      const values = join(cwd, "values.json");
      const formFactor = [{ is: "watch-app" }];
      await mkdir(cwd, { recursive: true });
      await writeFile(path, "# Notes\n");
      await writeFile(
        values,
        JSON.stringify({ "design.form-factor": formFactor, "design.nope": 1 }),
      );
      const result = await saveCommand(
        session,
        { operation: "save", path, values },
        cwd,
      );
      console.log(result.content);
      expect(result.isError).toBeUndefined();
      expect(session.project.data.values["design.form-factor"]).toEqual(
        formFactor,
      );
      expect(session.project.data.values["design.nope"]).toBeUndefined();

      const workspace = join(dataDirectory, "designer");
      await mkdir(workspace);
      const inputs =
        session.catalog.packages.get("designer")?.agent.inputs ?? null;
      expect(inputs).not.toBeNull();
      tempDirs.push(workspace);
      await seed(session, workspace, true, undefined, inputs, false);
      const seeded = (
        await readdir(join(workspace, ".inputs"), { recursive: true })
      ).sort();
      console.log(seeded.join(", "));
      expect(seeded).toContain("form-factor/watch-app/FORM-FACTOR.md");
      expect(seeded).toContain("form-factor/watch-app/sizes.json");
      expect(seeded).not.toContain("start");
    } finally {
      await session.close();
    }
  });
});

describe("project values saved on their own", () => {
  const openWithCli = async (projectId: string) => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "builder-values-"));
    tempDirs.push(dataDirectory);
    const { session } = await openTestSession({
      projectId,
      dataDirectory,
      forwarder,
    });
    const cwd = session.coordinatorWorkspace;
    await mkdir(cwd, { recursive: true });
    // The builder command as the coordinator's shell gives it; the stub sandbox takes whole paths.
    const builder = (...argv: string[]) =>
      runCall(coordinatorTools(session), {
        plugin: "",
        argv,
        stdin: "",
        cwd,
      });
    return { session, cwd, builder };
  };

  test("files nothing, and still leaves out names no plugin declares", async () => {
    const { session, cwd, builder } = await openWithCli("proj-values-alone");
    try {
      const values = join(cwd, "values.json");
      const write = (value: unknown) =>
        writeFile(values, JSON.stringify(value));
      await write({
        "design.form-factor": [{ is: "watch-app" }],
        "design.nope": 1,
      });
      const saved = await builder("files", "save", "--values", values);
      expect(saved.err).toBeUndefined();
      expect(saved.out).toContain("Saved the values design.form-factor.");
      expect(saved.out).toContain("Left out design.nope");
      expect(session.project.data.values["design.form-factor"]).toEqual([
        { is: "watch-app" },
      ]);
      expect(session.project.data.values["design.nope"]).toBeUndefined();

      await write({ "design.nope": 1 });
      const none = await builder("files", "save", "--values", values);
      expect(none.err).toContain("No value was saved.");
      expect((await builder("files", "save")).err).toContain(
        "Nothing was saved",
      );
      expect(
        (await builder("files", "save", "--values", values, "--title", "temp"))
          .err,
      ).toContain("Nothing was saved");
      expect(session.project.data.artifacts).toEqual([]);
    } finally {
      await session.close();
    }
  });

  test("a form factor written by the create-form-factor skill reaches a design and its review", async () => {
    const { session, cwd, builder } = await openWithCli("proj-own-form-factor");
    const sandbox = spyOn(Session.prototype, "sandbox").mockRejectedValue(
      new Error("no sandbox in this test"),
    );
    try {
      const mockup = () =>
        builder(
          "execute",
          "designer",
          "mockup",
          "--input",
          JSON.stringify({
            instruction: "Design a timer that opens from the Mac menu bar.",
            lookIdeas: "Left to us.",
            concepts: [{ label: "Workbench", direction: "Plain and dense." }],
            audience: "People at a Mac who time their work.",
            screens: ["timer: start and stop the timer"],
          }),
        );
      const steered = await mockup();
      expect(steered.err).toContain("builder skills get create-form-factor");
      expect(session.project.data.runs).toEqual([]);

      // The skill's own steps.
      await builder("skills", "get", "create-form-factor");
      const folder = join(cwd, "form-factors", "mac-menu-bar");
      await mkdir(folder, { recursive: true });
      const rules = "# Mac menu bar\n\nA panel under the menu bar.\n";
      await writeFile(join(folder, "FORM-FACTOR.md"), rules);
      const pack = () =>
        Bun.spawnSync(
          [
            process.execPath,
            ".skills/create-form-factor/pack.ts",
            '[{ "is": "mac-menu-bar" }]',
          ],
          { cwd, stderr: "pipe" },
        );
      expect(pack().stderr.toString()).toContain("sizes.json");
      const sizes = [{ name: "panel", width: 320, height: 400 }];
      await writeFile(join(folder, "sizes.json"), JSON.stringify(sizes));
      expect(pack().exitCode).toBe(0);
      const saved = await builder(
        "files",
        "save",
        "--values",
        join(cwd, "form-factors", "values.json"),
      );
      expect(saved.err).toBeUndefined();
      expect(session.project.data.artifacts).toEqual([]);

      // The designer is set up in full; only its sandbox does not start.
      expect((await mockup()).err).toContain("no sandbox in this test");
      const run = need(session.project.data.runs.at(-1));
      expect(run.assignment).toContain(
        "What it is designed for: mac-menu-bar.",
      );
      expect(run.assignment).toContain(
        "at the first size in its form factor's sizes.json",
      );
      const workspace = session.workspaceOf(run);
      const seeded = join(workspace, ".inputs", "form-factor", "mac-menu-bar");
      expect(await Bun.file(join(seeded, "FORM-FACTOR.md")).text()).toBe(rules);
      const seededSizes: unknown = await Bun.file(
        join(seeded, "sizes.json"),
      ).json();
      expect(seededSizes).toEqual(sizes);

      // Stands in for the designer, which copies the sizes into its design as its assignment says.
      const out = join(workspace, "out");
      await mkdir(join(out, ".shots"), { recursive: true });
      await writeFile(join(out, "DESIGN.md"), "# Timer\n");
      await writeFile(join(out, "index.html"), "<h1>Timer</h1>");
      await writeFile(join(out, ".shots", "timer.png"), "timer");
      await writeFile(
        join(out, "form-factor.json"),
        JSON.stringify([{ is: "mac-menu-bar", sizes: seededSizes }]),
      );
      await mkdir(join(cwd, "agents"), { recursive: true });
      await symlink(workspace, join(cwd, "agents", run.runId));
      const design = await builder(
        "files",
        "save",
        join(cwd, "agents", run.runId, "out"),
        "--title",
        "Workbench",
      );
      expect(design.err).toBeUndefined();
      const option = need(session.project.artifact("design_option"));
      const version = need(option.versions.at(-1));
      expect(version.formFactors).toEqual(["mac-menu-bar"]);
      const files = need(version.files);
      const facts = await designFacts(session.core, [files]);
      expect(facts.get(folderKey(files))).toEqual({
        shots: [".shots/timer.png"],
        formFactors: [{ is: "mac-menu-bar", sizes }],
      });
    } finally {
      sandbox.mockRestore();
      await session.close();
    }
  });
});
