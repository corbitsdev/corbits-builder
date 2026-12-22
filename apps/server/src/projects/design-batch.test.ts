import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db/db.ts";
import { openDesigning } from "./designer-harness.ts";
import { need } from "./shared.ts";

beforeAll(async () => {
  await migrate();
});

const FIVE = [
  { is: "phone-app", platform: "ios" },
  { is: "phone-app", platform: "android" },
  { is: "watch-app" },
  { is: "web-app" },
  { is: "tv-app" },
];
const KEYS = [
  "phone-app/ios",
  "phone-app/android",
  "watch-app",
  "web-app",
  "tv-app",
];
const TITLES = [
  "Workbench — Phone app (iOS)",
  "Workbench — Phone app (Android)",
  "Workbench — Watch app",
  "Workbench — Web app",
  "Workbench — Tv app",
];
const BOTH = [{ is: "phone-app", platform: "ios" }, { is: "watch-app" }];

const open = async (projectId: string, formFactor: unknown = FIVE) => {
  const project = await openDesigning(projectId);
  await project.save({
    "design.form-factors": {
      "tv-app": {
        "FORM-FACTOR.md": "# TV app",
        "sizes.json": '[{ "name": "tv", "width": 1920, "height": 1080 }]',
      },
    },
    "design.form-factor": formFactor,
  });
  const runs = () => project.session.project.data.runs;
  return {
    ...project,
    runs,
    keys: () => runs().map(({ formFactors }) => formFactors?.join()),
    working: () => runs().filter(({ status }) => status === "running").length,
  };
};

test("one call starts a designer for each form factor, four at once, and the coordinator hears once", async () => {
  const project = await open("proj-batch-five");
  try {
    await project.adopt("guided-design");
    const started = await project.mockup();
    expect(started.err).toBeUndefined();
    expect(started.out).toMatch(
      /^Started designer mockup as agent-\w+ \(Workbench for phone-app on ios\), agent-\w+ \(Workbench for phone-app on android\), agent-\w+ \(Workbench for watch-app\), agent-\w+ \(Workbench for web-app\)\.$/m,
    );
    expect(started.out).toContain(
      "Waiting: Workbench for tv-app: it starts by itself when another is done.",
    );
    expect(started.out).toContain("there is nothing to save");
    expect(new Set(project.keys())).toEqual(new Set(KEYS.slice(0, 4)));

    // Two end together: one place goes to the fifth, and nobody is told yet.
    project.designer("watch-app").finish("Three screens for the wrist.");
    project.designer("web-app").finish();
    await project.until(() => project.designers.size === 5);
    await project.until(() => project.filed().length === 2);
    expect(project.keys().at(-1)).toBe("tv-app");
    expect(project.notes()).toEqual([]);
    expect(project.working()).toBe(3);
    expect(project.steps()).toMatchObject({ mockup: "running" });

    for (const key of ["tv-app", "phone-app/ios", "phone-app/android"])
      project.designer(key).finish();
    const notes = await project.settled(1);
    expect(notes).toHaveLength(1);
    const [note = ""] = notes;
    expect(note).toContain("All 5 designs are ready. Builder has filed them");
    for (const title of TITLES) expect(note).toContain(`"${title}", a-`);
    expect(note).toContain("Three screens for the wrist.");
    expect(note).toContain("Next: open one review of every design that waits");
    expect(note).not.toContain("files save");
    expect(Object.fromEntries(project.filed())).toEqual(
      Object.fromEntries(TITLES.map((title) => [title, 1])),
    );
    expect(project.steps()).toMatchObject({ mockup: "done" });

    // One review covers what Builder filed.
    await project.builder("execute", "designer", "review");
    const [question] = project.session.project.openQuestions();
    expect(JSON.stringify(question?.asked).match(/"option"/g)).toHaveLength(5);
  } finally {
    await project.close();
  }
});

test("a call for one form factor starts it alone, and the coordinator files it", async () => {
  for (const [saved, input] of [
    [BOTH, { formFactor: "watch-app" }],
    [[{ is: "watch-app" }], {}],
  ] as const) {
    const project = await open("proj-batch-one", saved);
    try {
      expect((await project.mockup(input)).out).toMatch(
        /^Started designer mockup as agent-\w+ \(Workbench\)\.$/,
      );
      expect(project.keys()).toEqual(["watch-app"]);
      project.designer("watch-app").finish();
      const [note = ""] = await project.settled(1);
      expect(note).toContain(
        '/out --title "Workbench" to show it to the person',
      );
      expect(project.filed()).toEqual([]);
    } finally {
      await project.close();
    }
  }
});

test("one that fails leaves the others filed, and the message gives the call that makes only what is missing", async () => {
  const project = await open("proj-batch-fails");
  try {
    project.broken.add("web-app");
    const started = await project.mockup();
    // The one that did not start gave its place to the fifth.
    expect(started.out).toContain(
      "Not started: Workbench for web-app. no room for a sandbox",
    );
    expect(started.out).not.toContain("Waiting:");
    expect(project.working()).toBe(4);
    project.designer("phone-app/ios").finish();
    project.designer("phone-app/android").end({ error: "the model went away" });
    project.designer("watch-app").finish("Done.", null);
    project.designer("tv-app").end({ outOfTime: true });
    const notes = await project.settled(1);
    expect(notes).toHaveLength(1);
    const [note = ""] = notes;
    expect(note).toContain("1 of the 5 designs is ready. Builder has filed it");
    expect(note).toMatch(
      /- Workbench for phone-app on android, by agent-\w+, failed: the model went away/,
    );
    expect(note).toMatch(
      /- Workbench for web-app, by agent-\w+, failed: no room for a sandbox/,
    );
    expect(note).toMatch(
      /- Workbench for watch-app, by agent-\w+, failed: its design was not filed: .*holds its DESIGN.md/,
    );
    const tv = project.designer("tv-app").run.runId;
    expect(note).toContain(`Next: builder agents continue ${tv}`);
    expect(project.filed()).toEqual([["Workbench — Phone app (iOS)", 1]]);

    // The command in the message, as a shell reads it. The paused one is left for its own command.
    const command = need(
      note.split("\n").find((line) => line.startsWith("builder execute")),
    );
    const read = Bun.spawnSync([
      "sh",
      "-c",
      command.replace("builder", "printf '%s\\n'"),
    ]);
    const argv = read.stdout.toString().trimEnd().split("\n");
    expect(argv).toHaveLength(5);
    project.broken.clear();
    const before = project.runs().length;
    const again = await project.builder(...argv);
    expect(again.err).toBeUndefined();
    expect(again.out).toContain(`builder agents continue ${tv}`);
    expect(new Set(project.keys().slice(before))).toEqual(
      new Set(["phone-app/android", "watch-app", "web-app"]),
    );
    for (const key of ["phone-app/android", "watch-app", "web-app"])
      project.designer(key).finish();
    const second = need((await project.settled(2)).at(-1));
    expect(second).toContain("All 3 designs are ready");

    // A continued one is filed as the others were, and only what is not told yet is told.
    await project.builder("agents", "continue", tv);
    project.designer("tv-app").finish();
    const third = await project.settled(3);
    expect(third).toHaveLength(3);
    expect(third.at(-1)).toContain("The design is ready. Builder has filed it");
    expect(third.at(-1)).not.toContain("Phone app (iOS)");
    expect(project.filed()).toHaveLength(5);
  } finally {
    await project.close();
  }
});

test("a call none of whose designers starts is refused with each reason, and says nothing later", async () => {
  const project = await open("proj-batch-none", BOTH);
  try {
    project.broken.add("phone-app/ios").add("watch-app");
    const { err } = await project.mockup();
    expect(err).toBe(
      "No designer was started.\nWorkbench for phone-app on ios: no room for a sandbox\nWorkbench for watch-app: no room for a sandbox",
    );
    await Bun.sleep(30);
    expect(project.notes()).toEqual([]);
  } finally {
    await project.close();
  }
});

test("a picked idea becomes a full design for each form factor in one call", async () => {
  const project = await open("proj-batch-ideas", BOTH);
  try {
    for (const [index, label] of ["Workbench", "Friendly"].entries()) {
      const idea = { idea: true, concepts: [{ label, direction: "Plain." }] };
      expect((await project.mockup(idea)).err).toBeUndefined();
      for (const key of ["phone-app/ios", "watch-app"])
        project.designer(key).finish();
      const note = (await project.settled(index + 1)).at(-1);
      expect(note).toContain("builder execute designer choose");
    }
    expect(project.filed()).toHaveLength(4);
    expect((await project.mockup()).err).toBeUndefined();
    for (const key of ["phone-app/ios", "watch-app"])
      project.designer(key).finish(undefined, "Full");
    await project.settled(3);
    expect(Object.fromEntries(project.filed())).toEqual({
      "Workbench — Phone app (iOS)": 2,
      "Workbench — Watch app": 2,
      "Friendly — Phone app (iOS)": 1,
      "Friendly — Watch app": 1,
    });
    expect((await project.mockup()).err).toContain("each have a design");
  } finally {
    await project.close();
  }
});

test("a stopped one does not hold the message back, and stopping the project drops those that wait", async () => {
  const project = await open("proj-batch-stop");
  const { session } = project;
  try {
    await project.mockup();
    await session.stopRun(project.designer("web-app").run.runId);
    await project.until(() => project.designers.size === 5);
    for (const key of KEYS.filter((each) => each !== "web-app"))
      project.designer(key).finish();
    const [note = "", ...more] = await project.settled(1);
    expect(more).toEqual([]);
    expect(note).toContain("4 of the 5 designs are ready");
    expect(note).toMatch(/Workbench for web-app, by agent-\w+, was stopped/);
    expect(note).not.toContain("run this again");

    const compare = {
      anotherDesign: true,
      concepts: [{ label: "Friendly", direction: "Warm." }],
    };
    expect((await project.mockup(compare)).out).toContain("Waiting:");
    const { length } = project.runs();
    await session.stop();
    await Bun.sleep(30);
    expect(project.runs()).toHaveLength(length);
    expect(project.working()).toBe(0);
    expect(project.notes()).toHaveLength(1);
  } finally {
    await project.close();
  }
});

test("a form factor dropped while it waits is not designed", async () => {
  const project = await open("proj-batch-dropped");
  try {
    await project.mockup();
    await project.save({ "design.form-factor": FIVE.slice(0, 4) });
    for (const key of KEYS.slice(0, 4)) project.designer(key).finish();
    const [note = ""] = await project.settled(1);
    expect(note).toContain("All 4 designs are ready");
    expect(project.runs()).toHaveLength(4);
  } finally {
    await project.close();
  }
});
