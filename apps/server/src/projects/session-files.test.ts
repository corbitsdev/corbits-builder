import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Forwarder } from "../credentials/forward.ts";
import * as dbModule from "../db/db.ts";
import { clearInputsCache } from "./inputs.ts";
import { FILE_KIND } from "./project.ts";
import { saveCommand } from "./session-files.ts";
import { openTestSession } from "./session-mbt-harness.ts";

const blobs = new Map<string, Uint8Array>();
const dbSpies: { mockRestore(): void }[] = [];
const tempDirs: string[] = [];
let forwarder: Forwarder;

beforeAll(async () => {
  await dbModule.migrate();
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
  dbSpies.push(
    spyOn(dbModule, "writeBlob").mockImplementation(
      async (key: string, bytes: Uint8Array) => {
        blobs.set(key, new Uint8Array(bytes));
      },
    ),
    spyOn(dbModule, "readBlob").mockImplementation(
      async (key: string) =>
        blobs.get(key) as Uint8Array<ArrayBuffer> | undefined,
    ),
  );
});

afterEach(async () => {
  blobs.clear();
  for (const dir of tempDirs.splice(0)) {
    clearInputsCache(dir);
    await rm(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  forwarder.stop();
  for (const spy of dbSpies.splice(0)) spy.mockRestore();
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
});
