import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { fileFolder } from "./files.ts";
import { clearInputsCache, DESIGN_INPUTS, writeInputs } from "./inputs.ts";
import { saveCommand } from "./session-files.ts";
import { openTestSession } from "./session-mbt-harness.ts";

const dirs: string[] = [];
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
afterAll(async () => {
  forwarder.stop();
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

async function tree(root: string, files: Record<string, string>) {
  for (const [p, text] of Object.entries(files)) {
    await mkdir(join(root, p, ".."), { recursive: true });
    await writeFile(join(root, p), text);
  }
}
async function walk(root: string, at = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(root, at), { withFileTypes: true })) {
    const p = at ? `${at}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(root, p)));
    else out.push(p);
  }
  return out.sort();
}
async function open(id: string) {
  const dataDirectory = await mkdtemp(join(tmpdir(), "ff-check-"));
  dirs.push(dataDirectory);
  const { session } = await openTestSession({
    projectId: id,
    dataDirectory,
    forwarder,
  });
  return { session, dataDirectory };
}

test("A. a project value holds a list of two form factors", async () => {
  const { session } = await open("ff-values");
  try {
    const cwd = session.coordinatorWorkspace;
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, "notes.md"), "# Notes\n");
    const two = [{ is: "desktop-app" }, { is: "mac-menu-bar" }];
    await writeFile(
      join(cwd, "values.json"),
      JSON.stringify({
        "requirements.outline": two,
        "design.form-factor": two,
      }),
    );
    const result = await saveCommand(
      session,
      {
        operation: "save",
        path: join(cwd, "notes.md"),
        values: join(cwd, "values.json"),
      },
      cwd,
    );
    console.log("A result:", JSON.stringify(result.content));
    console.log(
      "A stored declared json value:",
      JSON.stringify(session.project.data.values["requirements.outline"]),
    );
    console.log(
      "A stored undeclared design.form-factor:",
      JSON.stringify(session.project.data.values["design.form-factor"] ?? null),
    );
    expect(session.project.data.values["requirements.outline"]).toEqual(two);
  } finally {
    await session.close();
  }
});

test("B. one design holds screens and shots for two form factors, and reaches the next agent as one folder", async () => {
  const { session, dataDirectory } = await open("ff-one-design");
  try {
    const dir = join(dataDirectory, "design");
    await tree(dir, {
      "index.html":
        '<section data-screen="home" data-form-factor="desktop-app"></section><section data-screen="tray" data-form-factor="mac-menu-bar"></section>',
      "DESIGN.md": "# Design",
      "tokens.css": ":root{}",
      ".shots/home.png": "a",
      ".shots/tray.png": "b",
      ".shots/mac-menu-bar/tray.png": "c",
      ".shots/tray@small.png": "d",
    });
    const files = await fileFolder(session.core, session.project.id, dir);
    const design = await session.project.file({
      kind: "design",
      title: "App",
      content: "# Design",
      files,
    });
    await session.project.approve(design.artifactId, design.version, "screen");
    const listed = session.listed().filter((a) => a.kind === "design");
    console.log("B designs listed:", listed.length);
    const ws = join(dataDirectory, "agent");
    await mkdir(ws, { recursive: true });
    await writeInputs(session, ws, DESIGN_INPUTS, false);
    console.log(
      "B agent gets:",
      JSON.stringify(await walk(join(ws, ".inputs"))),
    );
    clearInputsCache(ws);
  } finally {
    await session.close();
  }
});

test("C. two separate approved designs in one project", async () => {
  const { session, dataDirectory } = await open("ff-two-designs");
  try {
    const mk = async (name: string) => {
      const dir = join(dataDirectory, name);
      await tree(dir, {
        "index.html": `<h1>${name}</h1>`,
        "DESIGN.md": `# ${name}`,
      });
      return fileFolder(session.core, session.project.id, dir);
    };
    const a = await session.project.file({
      kind: "design",
      title: "Desktop app",
      formFactors: ["desktop-app"],
      content: "# Desktop",
      files: await mk("desktop"),
    });
    const b = await session.project.file({
      kind: "design",
      title: "Menu bar",
      formFactors: ["mac-menu-bar"],
      content: "# Menu bar",
      files: await mk("menubar"),
    });
    console.log(
      "C same artifact:",
      a.artifactId === b.artifactId,
      "versions:",
      a.version,
      b.version,
    );
    console.log(
      "C designs in project:",
      session.project.data.artifacts
        .filter((x) => x.kind === "design")
        .map((x) => `${x.title} v${x.versions.length}`),
    );
    const o1 = await session.project.file({
      kind: "design_option",
      title: "Desktop app",
      content: "# D",
      files: await mk("o1"),
    });
    const o2 = await session.project.file({
      kind: "design_option",
      title: "Menu bar",
      content: "# M",
      files: await mk("o2"),
    });
    console.log(
      "C options are separate artifacts:",
      o1.artifactId !== o2.artifactId,
    );
    const ws = join(dataDirectory, "agent2");
    await mkdir(ws, { recursive: true });
    await writeInputs(session, ws, DESIGN_INPUTS, false);
    console.log(
      "C agent gets:",
      JSON.stringify(await walk(join(ws, ".inputs"))),
    );
    clearInputsCache(ws);
  } finally {
    await session.close();
  }
});
