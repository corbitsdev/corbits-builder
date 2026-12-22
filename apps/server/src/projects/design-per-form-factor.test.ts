import { rejects } from "node:assert/strict";
import { beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { actionSteps } from "@corbits-builder/plan";
import { migrate } from "../db/db.ts";
import { openDesigning } from "./designer-harness.ts";
import { designFacts, folderKey } from "./files.ts";
import { DESIGN_INPUTS, filed, writeInputs } from "./inputs.ts";
import type { Session } from "./session.ts";
import { json, need } from "./shared.ts";

beforeAll(async () => {
  await migrate();
});

const BOTH = [{ is: "phone-app", platform: "ios" }, { is: "watch-app" }];
const PHONE_SIZE = { width: 390, height: 844 };
const WATCH_SIZE = { width: 198, height: 242 };

/** The input fields that name a form factor by its key. */
function named(key: string) {
  const [formFactor, platform] = key.split("/");
  return { formFactor, ...(platform === undefined ? {} : { platform }) };
}

/** A designing project, with what a test does to one form factor's design at a time. */
async function open(projectId: string, formFactor: unknown) {
  const project = await openDesigning(projectId, formFactor);
  const { session, builder } = project;

  const mockup = async (key?: string) => {
    const before = session.project.data.runs.length;
    const { err } = await project.mockup(key === undefined ? {} : named(key));
    if (session.project.data.runs.length === before) return { refusal: err };
    const run = need(session.project.data.runs.at(-1));
    return { run, workspace: session.workspaceOf(run) };
  };

  const savedOut = (runId: string) =>
    builder("files", "save", `agents/${runId}/out`, "--title", "Workbench");

  /** One designer run, whose model gets form-factor.json wrong, as a live one did. */
  const design = async (key: string | undefined, text: string) => {
    const { run, workspace, refusal } = await mockup(key);
    if (run === undefined) throw new Error(refusal);
    const out = join(workspace, "out");
    const page = Bun.file(join(out, "index.html"));
    const from = (await page.exists()) ? await page.text() : undefined;
    await mkdir(out, { recursive: true });
    await writeFile(
      join(out, "form-factor.json"),
      JSON.stringify([{ name: "watch", width: 1, height: 1 }]),
    );
    project.designer(need(run.formFactors).join()).finish(undefined, text);
    await project.until(() => session.run(run.runId).status === "completed");
    expect((await savedOut(run.runId)).err).toBeUndefined();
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

  return { ...project, mockup, savedOut, design, approve, designs };
}

test("a phone app and a watch app are two designs, each made, revised and approved on its own", async () => {
  const project = await open("proj-per-form-factor", BOTH);
  try {
    await project.adopt("guided-design");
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

    await project.approve("phone-app/ios");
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
    expect(coderReads).toContain("the approved design for phone-app on ios");
    expect(coderReads).toContain("the approved design for watch-app");
    const agent = join(project.dataDirectory, "agent");
    await mkdir(agent);
    await writeInputs(project.session, agent, DESIGN_INPUTS, false);
    expect((await readdir(join(agent, DESIGN_INPUTS))).sort()).toEqual([
      "workbench-phone-app-ios",
      "workbench-watch-app",
    ]);
  } finally {
    await project.close();
  }
});

test("an Android design never replaces the approved iPhone design", async () => {
  const project = await open("proj-two-platforms", [
    { is: "phone-app", platform: "ios" },
  ]);
  const { session } = project;
  try {
    await project.design(undefined, "iphone");
    await project.approve("phone-app/ios");
    const iphone = need(session.project.artifact("design"));
    expect(session.facts().facts.has("design_chosen")).toBe(true);

    await project.save({
      "design.form-factor": [
        { is: "phone-app", platform: "ios" },
        { is: "phone-app", platform: "android" },
      ],
    });
    // The iPhone's design does not count for Android.
    expect(session.facts().facts.has("design_chosen")).toBe(false);
    const unnamed = await project.mockup("phone-app");
    expect(unnamed.refusal).toContain('"platform": "android"');
    const review = await project.builder(
      "execute",
      "designer",
      "review",
      "--input",
      '{"formFactor":"phone-app"}',
    );
    expect(review.err).toContain('"platform": "android"');

    const android = await project.design("phone-app/android", "android");
    expect(android.from).toBeUndefined();
    await project.approve("phone-app/android");
    expect(session.facts().facts.has("design_chosen")).toBe(true);
    const approved = session.project.data.artifacts.filter(
      ({ kind }) => kind === "design",
    );
    expect(approved).toHaveLength(2);
    expect(approved[0]).toMatchObject({
      artifactId: iphone.artifactId,
      title: iphone.title,
      versions: [{ version: 1, formFactors: ["phone-app/ios"] }],
    });
    const kept = await session.project.content(need(approved[0]));
    expect(kept?.content).toContain("iphone");

    // Naming the iPhone's artifact does not put Android's design over it either.
    const over = await project.builder(
      "files",
      "save",
      join(session.coordinatorWorkspace, "agents", android.run.runId, "out"),
      "--id",
      iphone.artifactId,
    );
    expect(over.err).toContain("is the design for phone-app on ios");
    expect(over.err).toContain("without --id");
  } finally {
    await project.close();
  }
});

test("a review refuses an approval of a design it was not opened for", async () => {
  const project = await open("proj-review-check", BOTH);
  const { session, builder } = project;
  try {
    const review = (input: unknown) =>
      builder("execute", "designer", "review", "--input", json(input));
    await project.design("phone-app", "phone");
    // Nothing to review for the watch yet, and the refusal says how to get there.
    const early = await review({ formFactor: "watch-app" });
    expect(early.err).toContain("there is no design for watch-app yet");
    expect(early.err).toContain("builder execute designer mockup");
    await project.design("watch-app", "watch");
    const [phone, watch] = session.project.data.artifacts;
    const opened = await review({ formFactor: "phone-app" });
    expect(opened.err).toBeUndefined();
    const question = need(session.project.openQuestions()[0]);
    expect(question.asked).toMatchObject({
      input: {
        designs: [
          {
            option: phone?.artifactId,
            version: 1,
            title: phone?.title,
            formFactors: [{ is: "phone-app", platform: "ios" }],
          },
        ],
      },
    });
    const answer = (option: string) =>
      session.answer(question.id, {
        output: { decision: "approved", version: 1, option },
      });
    await rejects(
      answer(need(watch).artifactId),
      /not a design this review is for.* for phone-app on ios/,
    );
    expect(session.project.artifact("design")).toBeUndefined();
    // The review stays open for the right answer.
    await answer(need(phone).artifactId);
    expect(session.project.artifact("design")?.versions).toMatchObject([
      { formFactors: ["phone-app/ios"] },
    ]);
  } finally {
    await project.close();
  }
});

const THREE = [...BOTH, { is: "web-app" }];

const optionFor = (session: Session, key: string) => {
  const { artifactId: option, versions } = need(
    session.project.data.artifacts.find(
      ({ kind, versions: filed }) =>
        kind === "design_option" && filed.at(-1)?.formFactors?.join() === key,
    ),
  );
  return { option, version: need(versions.at(-1)).version };
};

test("one review covers every waiting design, and one answer approves them all", async () => {
  const project = await open("proj-one-review", THREE);
  const { session, builder } = project;
  try {
    await project.adopt("guided-design");
    await project.design("phone-app", "phone");
    await project.design("watch-app", "watch");
    await project.design("web-app", "web");
    const opened = await builder("execute", "designer", "review");
    expect(opened.err).toBeUndefined();
    const question = need(session.project.openQuestions()[0]);
    const [phone, watch, web] = ["phone-app/ios", "watch-app", "web-app"].map(
      (key) => optionFor(session, key),
    );
    expect(question.asked).toMatchObject({
      input: {
        designs: [
          { ...phone, formFactors: [{ is: "phone-app", platform: "ios" }] },
          { ...watch, formFactors: [{ is: "watch-app" }] },
          { ...web, formFactors: [{ is: "web-app" }] },
        ],
      },
    });
    const answer = (output: Record<string, unknown>) =>
      session.answer(question.id, {
        output,
      });
    await rejects(
      answer({ decision: "changes", version: 1, message: "Bigger" }),
      /does not say which design to change/,
    );
    await rejects(
      answer({
        decision: "changes",
        options: [phone],
        changes: [{ ...phone, message: "Bigger" }],
      }),
      /both approved and to be changed/,
    );
    await answer({ decision: "approved", options: [phone, watch, web] });
    const filed = session.project.data.artifacts.filter(
      ({ kind }) => kind === "design",
    );
    expect(
      filed.map(({ approvedVersion, versions }) => [
        approvedVersion,
        versions.at(-1)?.formFactors?.join(),
      ]),
    ).toEqual([
      [1, "phone-app/ios"],
      [1, "watch-app"],
      [1, "web-app"],
    ]);
    expect(project.steps()).toMatchObject({ mockup: "done", review: "done" });
    expect(session.facts().facts.has("design_chosen")).toBe(true);
  } finally {
    await project.close();
  }
});

test("a review can approve some designs and ask for changes on others, and the next one covers those", async () => {
  const project = await open("proj-some-approved", THREE);
  const { session, builder } = project;
  try {
    await project.adopt("guided-design");
    await project.design("phone-app", "phone");
    await project.design("watch-app", "watch");
    await project.design("web-app", "web");
    const phone = optionFor(session, "phone-app/ios");
    const web = optionFor(session, "web-app");
    const watch = optionFor(session, "watch-app");
    await builder("execute", "designer", "review");
    await session.answer(need(session.project.openQuestions()[0]).id, {
      output: {
        decision: "changes",
        options: [phone, web],
        changes: [{ ...watch, message: "Bigger digits" }],
      },
    });
    const approved = () =>
      session.project.data.artifacts
        .filter(({ kind }) => kind === "design")
        .map(({ versions }) => versions.at(-1)?.formFactors?.join());
    expect(approved()).toEqual(["phone-app/ios", "web-app"]);
    // The step is not done while the watch has no approved design.
    expect(project.steps()).toMatchObject({ review: "not_started" });

    await project.design("watch-app", "watch, bigger");
    await builder("execute", "designer", "review");
    const again = need(session.project.openQuestions()[0]);
    expect(again.asked).toMatchObject({
      input: { designs: [{ option: watch.option, version: 2 }] },
    });
    await session.answer(again.id, {
      output: { decision: "approved", version: 2, option: watch.option },
    });
    expect(approved()).toEqual(["phone-app/ios", "web-app", "watch-app"]);
    expect(project.steps()).toMatchObject({ review: "done" });
  } finally {
    await project.close();
  }
});

test("a dropped form factor's design does not keep the rest waiting", async () => {
  const project = await open("proj-dropped", BOTH);
  const { session } = project;
  try {
    await project.adopt("guided-design");
    await project.design("phone-app", "phone");
    await project.approve("phone-app/ios");
    // The watch's design is never approved, and then the person drops the watch.
    await project.design("watch-app", "watch");
    expect(session.facts().facts.has("design_chosen")).toBe(false);
    await project.save({
      "design.form-factor": [{ is: "phone-app", platform: "ios" }],
    });
    expect(session.facts().facts.has("design_chosen")).toBe(true);
    expect(project.steps()).toMatchObject({ mockup: "done", review: "done" });
  } finally {
    await project.close();
  }
});

test("rewriting the plan does not put approved designs back to do", async () => {
  const project = await open("proj-plan-truth", [
    { is: "phone-app", platform: "ios" },
  ]);
  const { builder } = project;
  try {
    await project.design("phone-app", "phone");
    await project.approve("phone-app/ios");
    // Steps put on the plan after the work was approved, as a live coordinator did.
    const plan = await builder(
      "set_plan",
      "--steps",
      json([
        { title: "Craft", plugin: "designer", action: "mockup" },
        { title: "Review", plugin: "designer", action: "review" },
      ]),
    );
    expect(plan.err).toBeUndefined();
    expect(project.steps()).toEqual({ Craft: "done", Review: "done" });
    // A form factor added later puts them back to do.
    await project.save({
      "design.form-factor": [
        { is: "phone-app", platform: "ios" },
        { is: "web-app" },
      ],
    });
    expect(project.steps()).toEqual({
      Craft: "not_started",
      Review: "not_started",
    });
  } finally {
    await project.close();
  }
});

test("a design's title says which form factor it is for once the project has several", async () => {
  const project = await open("proj-titles", [{ is: "watch-app" }]);
  const { session, savedOut, design } = project;
  const titles = () =>
    session.project.data.artifacts.map(({ title, versions }) => [
      title,
      versions.length,
    ]);
  try {
    await design(undefined, "watch");
    expect(titles()).toEqual([["Workbench", 1]]);
    await project.save({ "design.form-factor": BOTH });
    const phone = await design("phone-app", "phone");
    // The designer is called again by the plain label, and its folder is saved by it.
    const again = await design("phone-app", "phone, larger");
    expect(again.from).toBe("phone");
    await design("watch-app", "watch, larger");
    expect(titles()).toEqual([
      ["Workbench — Watch app", 2],
      ["Workbench — Phone app (iOS)", 2],
    ]);
    await project.approve("phone-app/ios");
    expect(session.project.artifact("design")?.title).toBe(
      "Workbench — Phone app (iOS)",
    );
    expect((await savedOut(phone.run.runId)).err).toBeUndefined();
    expect(titles()).toHaveLength(3);
  } finally {
    await project.close();
  }
});

test("a form factor no design could start from is refused when it is saved", async () => {
  const project = await open("proj-checked-save", [{ is: "watch-app" }]);
  const { session, builder } = project;
  const attempt = async (values: unknown) => {
    const path = join(session.coordinatorWorkspace, "values.json");
    await writeFile(path, json(values));
    return builder("files", "save", "--values", path);
  };
  const stored = () => session.project.data.values["design.form-factor"];
  try {
    const refused = await attempt({
      "design.form-factor": [{ is: "web-app", platform: "phone" }],
      "look.font-primary": "Inter",
    });
    expect(refused.err).toContain("Nothing was saved:");
    expect(refused.err).toContain('save {"is":"web-app","size":"phone"}');
    expect(stored()).toEqual([{ is: "watch-app" }]);
    expect(session.project.data.values["look.font-primary"]).toBeUndefined();
    const unwritten = await attempt({
      "design.form-factor": [{ is: "mac-menu-bar" }],
    });
    expect(unwritten.err).toContain("there is no form factor mac-menu-bar");
    // One written for the project is saved in the same command as the choice of it.
    const together = await attempt({
      "design.form-factors": {
        "mac-menu-bar": {
          "FORM-FACTOR.md": "# Mac menu bar",
          "sizes.json": '[{ "name": "panel", "width": 320, "height": 400 }]',
        },
      },
      "design.form-factor": [{ is: "mac-menu-bar" }],
    });
    expect(together.err).toBeUndefined();
    expect(stored()).toEqual([{ is: "mac-menu-bar" }]);
    // Other values are none of its business.
    expect(
      (await attempt({ "look.font-primary": "Inter" })).err,
    ).toBeUndefined();
  } finally {
    await project.close();
  }
});

test("Builder writes a design's form-factor.json itself, whatever the designer left there", async () => {
  const project = await open("proj-builder-writes", BOTH);
  try {
    const { run, workspace } = await project.mockup("phone-app");
    if (run === undefined) throw new Error("the designer did not start");
    const out = join(workspace, "out");
    const written = join(out, "form-factor.json");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "DESIGN.md"), "# Phone\n");
    for (const left of [undefined, '[{ "is": "watch-app" }]', "not JSON"]) {
      await rm(written, { force: true });
      if (left !== undefined) await writeFile(written, left);
      expect((await project.savedOut(run.runId)).err).toBeUndefined();
      expect(await Bun.file(written).json()).toMatchObject([
        { is: "phone-app", platform: "ios", sizes: [PHONE_SIZE] },
      ]);
    }
  } finally {
    await project.close();
  }
});

test("steps added for a new form factor are to do, and the coder's waits for the review", async () => {
  const project = await open("proj-design-again", [{ is: "web-app" }]);
  const { session } = project;
  try {
    await project.design(undefined, "web");
    await project.approve("web-app");
    await session.project.file({
      kind: "app",
      title: "App",
      content: JSON.stringify({ files: { "index.html": "WEB" } }),
    });
    await project.save({
      "design.form-factor": [{ is: "web-app" }, { is: "watch-app" }],
    });
    await Bun.sleep(5);
    const set = await project.builder(
      "set_plan",
      "--steps",
      json([
        { title: "Design", plugin: "designer", action: "mockup" },
        { title: "Review", plugin: "designer", action: "review" },
        { title: "Build", plugin: "coder", action: "change" },
      ]),
    );
    expect(set.err).toBeUndefined();
    expect(project.steps()).toEqual({
      Design: "not_started",
      Review: "not_started",
      Build: "not_started",
    });
    const [, review, build] = actionSteps(session.planSteps());
    expect(build?.after).toBe(need(review).id);
    await project.design("watch-app", "watch");
    await project.approve("watch-app");
    expect(project.steps()).toEqual({
      Design: "done",
      Review: "done",
      Build: "not_started",
    });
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
    await project.approve("phone-app/ios");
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
          formFactors: BOTH,
        }),
      );
    await project.design("phone-app", "phone");
    await project.approve("phone-app/ios");
    await project.design("watch-app", "watch");
    const held = await build();
    // It opens the review of the design still waiting instead of starting the coder.
    expect(held.out).toContain("Opened designer review");
    const coders = () =>
      session.project.data.runs.filter(({ role }) => role === "coder").length;
    expect(coders()).toBe(0);
    await project.approve("watch-app");
    expect(session.facts().facts.has("design_chosen")).toBe(true);
    // The last approval lets the held build go on, told that the project may hold several designs.
    expect(coders()).toBe(1);
    expect(session.project.data.runs.at(-1)?.assignment).toContain(
      "one folder each in .builder/",
    );
  } finally {
    await project.close();
  }
});

test("a project that never saved a form factor reviews its designs as before", async () => {
  const project = await open("proj-review-as-before", null);
  const { session, builder } = project;
  const option = (title: string) =>
    session.project.file({ kind: "design_option", title, content: title });
  try {
    await option("Pastel");
    // A title that ends like Builder's own is another title here.
    await option("Pastel — Web app");
    const opened = await builder("execute", "designer", "review");
    expect(opened.err).toBeUndefined();
    const question = need(session.project.openQuestions()[0]);
    expect(question.asked).toMatchObject({ input: {} });
    expect(json(question.asked)).not.toContain("designs");
    // One filed while the review is open is the one it shows, so it can be approved there.
    const later = await option("Ink");
    await session.answer(question.id, {
      output: { decision: "approved", version: 1, option: later.artifactId },
    });
    expect(session.project.artifact("design")?.title).toBe("Ink");
    expect(session.project.data.artifacts.map(({ title }) => title)).toEqual([
      "Pastel",
      "Pastel — Web app",
      "Ink",
      "Ink",
    ]);
  } finally {
    await project.close();
  }
});

/** Runs coder change on a project with code, up to its coder's sandbox. */
async function changing(project: Awaited<ReturnType<typeof open>>) {
  await project.session.project.file({
    kind: "app",
    title: "App",
    content: JSON.stringify({ files: { "index.ts": "export {};" } }),
  });
  return async (formFactors?: unknown) => {
    const { err } = await project.builder(
      "execute",
      "coder",
      "change",
      "--input",
      json({
        instruction: "Add the iPhone app beside the website, sharing its data.",
        ...(formFactors === undefined ? {} : { formFactors }),
      }),
    );
    return need(err);
  };
}

test("a new kind of app is designed and approved before the coder builds it", async () => {
  const project = await open("proj-new-kind", [{ is: "web-app" }]);
  const ios = { is: "phone-app", platform: "ios" };
  try {
    const change = await changing(project);
    await project.design(undefined, "web");
    expect(await change([{ is: "web-app" }])).toContain(
      "there is no approved design for web-app",
    );
    await project.approve("web-app");

    const unnamed = await change();
    expect(unnamed).toContain("does not say which kinds of screen it is for");
    expect(unnamed).toContain('[{"is":"web-app"}]');
    const unsaved = await change([ios]);
    expect(unsaved).toContain("phone-app on ios is not in the project's");
    expect(unsaved).toContain(
      "save it in design.form-factor, run the designer for it, have the person approve, then call again.",
    );
    await project.save({ "design.form-factor": [{ is: "web-app" }, ios] });
    expect(await change([{ is: "web-app" }, ios])).toContain(
      "there is no approved design for phone-app on ios",
    );
    // The website's own code is not held up by the phone's design.
    expect(await change([{ is: "web-app" }])).toContain(
      "no room for a sandbox",
    );
    await project.design("phone-app", "phone");
    await project.approve("phone-app/ios");
    expect(await change([ios])).toContain("no room for a sandbox");
  } finally {
    await project.close();
  }
});

test("a project that never saved a form factor changes its code as before", async () => {
  const project = await open("proj-no-form-factor", null);
  try {
    const change = await changing(project);
    expect(await change()).toContain("no room for a sandbox");
    expect(await change([{ is: "phone-app" }])).toContain(
      "the project has no design.form-factor saved",
    );
  } finally {
    await project.close();
  }
});

test("a project whose person skipped the design steps is not asked for a design", async () => {
  const project = await open("proj-design-skipped", [{ is: "web-app" }]);
  try {
    await project.adopt("guided-design");
    const { session } = project;
    const plan = need(session.project.data.plan);
    const skipped = { by: "person" as const, why: "No", at: "2026-01-01" };
    await session.project.record({
      type: "plan.saved",
      plan: {
        ...plan,
        steps: plan.steps.map((step) => ({ ...step, skipped })),
      },
    });
    const change = await changing(project);
    expect(await change([{ is: "web-app" }])).toContain(
      "no room for a sandbox",
    );
  } finally {
    await project.close();
  }
});
