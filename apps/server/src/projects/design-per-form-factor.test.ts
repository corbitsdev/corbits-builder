import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import {
  cp,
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
import { actionSteps } from "@corbits-builder/plan";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { designFacts, folderKey } from "./files.ts";
import {
  clearInputsCache,
  DESIGN_INPUTS,
  filed,
  writeInputs,
} from "./inputs.ts";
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

const BOTH = [{ is: "phone-app", platform: "ios" }, { is: "watch-app" }];
const PHONE_SIZE = { width: 390, height: 844 };
const WATCH_SIZE = { width: 198, height: 242 };

/** A project the coordinator works in by its own commands; only the designer itself is stood in for. */
async function open(projectId: string, formFactor: unknown) {
  const dataDirectory = await mkdtemp(join(tmpdir(), "builder-per-form-"));
  tempDirs.push(dataDirectory);
  const { session } = await openTestSession({
    projectId,
    dataDirectory,
    forwarder,
  });
  const sandbox = spyOn(Session.prototype, "sandbox").mockRejectedValue(
    new Error("no sandbox in this test"),
  );
  const cwd = session.coordinatorWorkspace;
  await mkdir(join(cwd, "agents"), { recursive: true });
  const builder = (...argv: string[]) =>
    runCall(coordinatorTools(session), { plugin: "", argv, stdin: "", cwd });
  const save = async (values: unknown) => {
    const path = join(cwd, "values.json");
    await writeFile(path, JSON.stringify(values));
    const saved = await builder("files", "save", "--values", path);
    expect(saved.err).toBeUndefined();
  };
  await save({ "design.form-factor": formFactor });

  /** Puts a ready-made plan on the project, past its optional screens and the look. */
  const adopt = async (handle: string) => {
    const set = await builder("set_plan", "--plan", handle);
    expect(set.err).toBeUndefined();
    const plan = need(session.project.data.plan);
    const skipped = { by: "person" as const, why: "Chosen", at: "2026-01-01" };
    await session.project.record({
      type: "plan.saved",
      plan: {
        ...plan,
        steps: plan.steps.map((step) =>
          "action" in step &&
          ["design-application", "decide-layout", "sign-off"].includes(
            step.action,
          )
            ? { ...step, skipped }
            : step,
        ),
      },
    });
  };

  /** Runs the mockup, up to its designer's sandbox. */
  const mockup = async (formFactorOf?: string) => {
    const before = session.project.data.runs.length;
    const { err } = await builder(
      "execute",
      "designer",
      "mockup",
      "--input",
      JSON.stringify({
        instruction:
          "Design a running tracker that shows today's run and past runs.",
        lookIdeas: "Left to us.",
        concepts: [{ label: "Workbench", direction: "Plain and dense." }],
        audience: "Runners.",
        screens: ["home: today's run"],
        ...(formFactorOf === undefined ? {} : { formFactor: formFactorOf }),
      }),
    );
    if (session.project.data.runs.length === before) return { refusal: err };
    expect(err).toContain("no sandbox in this test");
    const run = need(session.project.data.runs.at(-1));
    const workspace = session.workspaceOf(run);
    await symlink(workspace, join(cwd, "agents", run.runId));
    return { run, workspace };
  };

  const savedOut = (runId: string) =>
    builder(
      "files",
      "save",
      join(cwd, "agents", runId, "out"),
      "--title",
      "Workbench",
    );

  /** One designer run, which designs for exactly the form factors its workspace was seeded with. */
  const design = async (formFactorOf: string | undefined, text: string) => {
    const { run, workspace, refusal } = await mockup(formFactorOf);
    if (run === undefined) throw new Error(refusal);
    const seeded = join(workspace, ".inputs", "form-factor");
    const names = (await readdir(seeded)).sort();
    const entries = await Promise.all(
      names.map(async (is) => ({
        is,
        sizes: (await Bun.file(join(seeded, is, "sizes.json")).json()) as {
          width: number;
          height: number;
        }[],
      })),
    );
    const out = join(workspace, "out");
    const from = (await Bun.file(join(out, "index.html")).exists())
      ? await Bun.file(join(out, "index.html")).text()
      : undefined;
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "DESIGN.md"), `# ${text}\n`);
    await writeFile(join(out, "index.html"), text);
    await writeFile(join(out, "form-factor.json"), JSON.stringify(entries));
    const saved = await savedOut(run.runId);
    expect(saved.err).toBeUndefined();
    return { run, from };
  };

  const approve = async (title: string) => {
    const option = need(
      session.project.data.artifacts.find(
        ({ kind, versions }) =>
          kind === "design_option" &&
          versions.at(-1)?.formFactors?.join() === title,
      ),
    );
    if (session.project.openQuestions().length === 0)
      await builder("execute", "designer", "review");
    await session.answer(need(session.project.openQuestions()[0]).id, {
      output: {
        decision: "approved",
        option: option.artifactId,
        version: need(option.versions.at(-1)).version,
      },
    });
  };

  const designs = async (kind: "design" | "design_option") => {
    const found = session.project.data.artifacts.filter(
      (each) => each.kind === kind,
    );
    return Promise.all(
      found.map(async ({ versions }) => {
        const files = need(versions.at(-1)?.files);
        const facts = await designFacts(session.core, [files]);
        const listed = facts.get(folderKey(files))?.formFactors ?? [];
        return {
          version: versions.length,
          is: listed.map(({ is }) => is),
          sizes: listed.flatMap(({ sizes }) =>
            sizes.map(({ width, height }) => ({ width, height })),
          ),
        };
      }),
    );
  };

  const steps = () =>
    Object.fromEntries(
      actionSteps(session.planSteps()).map(({ id, title, action, state }) => [
        session.project.data.plan?.steps.some(
          (step) => step.id === id && "plan" in step,
        )
          ? action
          : title,
        state,
      ]),
    );

  const close = async () => {
    sandbox.mockRestore();
    await session.close();
  };
  return {
    session,
    builder,
    mockup,
    savedOut,
    adopt,
    design,
    approve,
    designs,
    steps,
    close,
    dataDirectory,
  };
}

test("a phone app and a watch app are two designs, each made, revised and approved on its own", async () => {
  const project = await open("proj-per-form-factor", BOTH);
  try {
    await project.adopt("guided-design");
    const unnamed = await project.mockup();
    expect(unnamed.refusal).toContain("mockup once for each");
    expect(project.session.project.data.runs).toEqual([]);

    await project.design("phone-app", "phone one");
    expect(project.steps()["mockup"]).not.toBe("done");
    const watch = await project.design("watch-app", "watch one");
    expect(watch.from).toBeUndefined();
    expect(await project.designs("design_option")).toMatchObject([
      { version: 1, is: ["phone-app"] },
      { version: 1, is: ["watch-app"], sizes: [WATCH_SIZE] },
    ]);
    const [phone] = await project.designs("design_option");
    expect(phone?.sizes).toContainEqual(PHONE_SIZE);
    expect(phone?.sizes).not.toContainEqual(WATCH_SIZE);
    expect(project.steps()).toMatchObject({ mockup: "done" });

    // The second pass on the phone starts from the phone's design and leaves the watch's as it was.
    const again = await project.design("phone-app", "phone two");
    expect(again.from).toBe("phone one");
    expect(await project.designs("design_option")).toMatchObject([
      { version: 2, is: ["phone-app"] },
      { version: 1, is: ["watch-app"] },
    ]);

    await project.approve("phone-app");
    expect(project.steps()["review"]).not.toBe("done");
    expect(project.session.facts().facts.has("design_chosen")).toBe(false);
    await project.approve("watch-app");
    expect(project.steps()["review"]).toBe("done");
    expect(project.session.facts().facts.has("design_chosen")).toBe(true);
    expect(await project.designs("design")).toMatchObject([
      { version: 1, is: ["phone-app"] },
      { version: 1, is: ["watch-app"] },
    ]);
    const coderReads = filed(project.session).startHere([], true);
    expect(coderReads).toContain("the approved design for phone-app");
    expect(coderReads).toContain("the approved design for watch-app");
  } finally {
    await project.close();
  }
});

test("a step that names a form factor waits for that one, and one that names none waits for all", async () => {
  const project = await open("proj-named-steps", BOTH);
  try {
    const review = { plugin: "designer", action: "review" };
    const set = await project.builder(
      "set_plan",
      "--steps",
      JSON.stringify([
        { title: "Phone", ...review, input: { formFactor: "phone-app" } },
        { title: "Watch", ...review, input: { formFactor: "watch-app" } },
        { title: "All", ...review },
      ]),
    );
    expect(set.err).toBeUndefined();
    await Bun.sleep(5);
    await project.design("phone-app", "phone");
    await project.approve("phone-app");
    expect(project.steps()).toEqual({
      Phone: "done",
      Watch: "not_started",
      All: "not_started",
    });
    await project.design("watch-app", "watch");
    await project.approve("watch-app");
    expect(new Set(Object.values(project.steps()))).toEqual(new Set(["done"]));
  } finally {
    await project.close();
  }
});

test("the first build waits until every form factor's design is approved", async () => {
  const project = await open("proj-coder-waits", BOTH);
  try {
    await project.adopt("build-web-app");
    const { session } = project;
    for (const kind of ["product_requirements", "build_plan"]) {
      const document = await session.project.file({
        kind,
        title: kind,
        content: `# ${kind}`,
      });
      await session.project.approve(
        document.artifactId,
        document.version,
        "pane",
      );
    }
    const build = () =>
      project.builder(
        "execute",
        "coder",
        "build",
        "--input",
        JSON.stringify({
          instruction:
            "Build the running tracker as its approved designs show it.",
        }),
      );
    await project.design("phone-app", "phone");
    await project.approve("phone-app");
    await project.design("watch-app", "watch");
    const held = await build();
    // It opens the review of the design still waiting instead of starting the coder.
    expect(held.out).toContain("Opened designer review");
    const coders = () =>
      session.project.data.runs.filter(({ role }) => role === "coder").length;
    expect(coders()).toBe(0);
    await project.approve("watch-app");
    expect(session.facts().facts.has("design_chosen")).toBe(true);
    // The last approval lets the held build go on.
    expect(coders()).toBe(1);
  } finally {
    await project.close();
  }
});

test("a design run for one form factor is not saved with another's screens", async () => {
  const project = await open("proj-one-only", BOTH);
  try {
    const { run, workspace } = await project.mockup("phone-app");
    if (run === undefined) throw new Error("the designer did not start");
    const out = join(workspace, "out");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "DESIGN.md"), "# Both\n");
    expect((await project.savedOut(run.runId)).err).toContain("is missing");
    await writeFile(
      join(out, "form-factor.json"),
      JSON.stringify([{ is: "phone-app" }, { is: "watch-app" }]),
    );
    const refused = await project.savedOut(run.runId);
    expect(refused.err).toContain("this design is for phone-app");
    expect(refused.err).toContain("names phone-app and watch-app");
    expect(await project.designs("design_option")).toEqual([]);

    // What the refusal says to do.
    const copy = join(project.session.coordinatorWorkspace, "copy");
    await cp(out, copy, { recursive: true });
    await writeFile(
      join(copy, "form-factor.json"),
      JSON.stringify([
        { is: "phone-app", sizes: [{ name: "phone", ...PHONE_SIZE }] },
      ]),
    );
    const saved = await project.builder(
      "files",
      "save",
      copy,
      "--kind",
      "design_option",
      "--title",
      "Workbench",
    );
    expect(saved.err).toBeUndefined();
    expect(await project.designs("design_option")).toEqual([
      { version: 1, is: ["phone-app"], sizes: [PHONE_SIZE] },
    ]);
  } finally {
    await project.close();
  }
});

test("a design made for both before this stays whole, and a later phone design takes over only the phone", async () => {
  const project = await open("proj-made-for-both", BOTH);
  const { session } = project;
  const record = async (kind: string, title: string, formFactors: string[]) => {
    const item = await session.project.file(
      {
        kind,
        title,
        content: `# ${title} ${String(Bun.nanoseconds())}`,
        formFactors,
      },
      { step: "s" },
    );
    if (kind === "design")
      await session.project.approve(item.artifactId, item.version, "screen");
    await Bun.sleep(5);
    return item;
  };
  try {
    const both = ["phone-app", "watch-app"];
    await record("design_option", "Workbench", both);
    const whole = await record("design", "Workbench", both);
    expect(session.facts().facts.has("design_chosen")).toBe(true);

    const { run } = await project.mockup();
    expect(run?.formFactors).toEqual(both);
    const revised = await record("design_option", "Workbench", both);
    expect(revised.version).toBe(2);
    expect(session.facts().facts.has("design_chosen")).toBe(false);
    const again = await record("design", "Workbench", both);
    expect(again).toMatchObject({ artifactId: whole.artifactId, version: 2 });
    expect(session.facts().facts.has("design_chosen")).toBe(true);

    await record("design_option", "Phone look", ["phone-app"]);
    expect(session.facts().facts.has("design_chosen")).toBe(false);
    const phone = await record("design", "Phone look", ["phone-app"]);
    expect(phone).toMatchObject({ version: 1 });
    expect(phone.artifactId).not.toBe(whole.artifactId);
    expect(session.facts().facts.has("design_chosen")).toBe(true);
    const coderReads = need(filed(session).startHere([], true)).split("\n");
    expect(coderReads.find((line) => line.includes("/workbench/"))).toContain(
      "the approved design for watch-app:",
    );
    expect(coderReads.find((line) => line.includes("/phone-look/"))).toContain(
      "the approved design for phone-app:",
    );
    const agent = join(project.dataDirectory, "agent");
    await mkdir(agent);
    await writeInputs(session, agent, DESIGN_INPUTS, false);
    expect((await readdir(join(agent, DESIGN_INPUTS))).sort()).toEqual([
      "phone-look",
      "workbench",
    ]);
    clearInputsCache(agent);
  } finally {
    await project.close();
  }
});

test("a project for one form factor names none, and its next design is the same one's next version", async () => {
  const project = await open("proj-one-form-factor", [{ is: "watch-app" }]);
  try {
    await project.adopt("guided-design");
    const first = await project.design(undefined, "watch one");
    expect(first.run.formFactors).toBeUndefined();
    expect(project.steps()["mockup"]).toBe("done");
    const second = await project.design(undefined, "watch two");
    expect(second.from).toBe("watch one");
    expect(await project.designs("design_option")).toEqual([
      { version: 2, is: ["watch-app"], sizes: [WATCH_SIZE] },
    ]);
    await project.approve("watch-app");
    expect(project.steps()["review"]).toBe("done");
  } finally {
    await project.close();
  }
});
