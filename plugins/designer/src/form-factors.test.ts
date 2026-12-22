import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type } from "arktype";
import type { StarterProject } from "@corbits-builder/plugin";
import plugin from "../plugin.ts";
import { FORM_FACTOR, OWN_FORM_FACTORS } from "./form-factors.ts";
import designInputs from "./inputs.ts";
import { formFactorFiles } from "./skills.ts";
import starter from "./start.ts";

const Sizes = type({
  "+": "reject",
  name: "string > 0",
  width: "number.integer > 0",
  height: "number.integer > 0",
})
  .array()
  .atLeastLength(1);

const MENU_BAR = {
  "FORM-FACTOR.md": "# Mac menu bar\n\nA panel that drops from the menu bar.\n",
  "sizes.json": '[{ "name": "panel", "width": 320, "height": 400 }]\n',
};
const OWN = {
  [FORM_FACTOR]: [{ is: "mac-menu-bar" }],
  [OWN_FORM_FACTORS]: { "mac-menu-bar": MENU_BAR },
};

const seeded = (value: unknown, label?: string) =>
  designInputs("", {
    values: { [FORM_FACTOR]: value },
    ...(label === undefined ? {} : { concept: { label } }),
  });

const pathsIn = (files: Record<string, string>, folder: string) =>
  Object.keys(files)
    .filter((path) => path.startsWith(`${folder}/`))
    .sort();

function unused(): never {
  throw new Error("the designer's start does not call this");
}

type OnFile = { title: string; formFactors: string[] };

/** The assignment a start writes for a project with these values, or its refusal. */
async function started(
  values: Readonly<Record<string, unknown>>,
  label = "Workbench",
  given: { formFactor?: string; onFile?: OnFile[]; atWork?: OnFile[] } = {},
) {
  let assignment = "";
  let formFactors: readonly string[] | undefined;
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: async () => ({
      facts: new Set(["filed:product_requirements"]),
      personFacts: new Set(),
      approvalGates: { design: true, build: true },
      artifacts: (given.onFile ?? []).map((item) => ({
        kind: "design_option",
        ...item,
      })),
    }),
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
    working: async () =>
      (given.atWork ?? []).map(({ title, formFactors: forThese }, index) => ({
        runId: `active-${String(index)}`,
        role: "designer",
        state: "working",
        concept: title,
        formFactors: forThese,
      })),
    startConcepts: async (run) =>
      run.concepts.map((concept) => {
        formFactors = concept.formFactors;
        assignment = run.assignment(
          {
            versions: new Map(),
            approved: () => undefined,
            document: unused,
            design: unused,
            startHere: () => undefined,
          },
          concept,
        );
        return { concept: concept.label, runId: "run-1" };
      }),
    deploy: unused,
  };
  try {
    await starter.run(
      { workflow: "designer" },
      {
        instruction: "Design it.",
        lookIdeas: "Left to us.",
        concepts: [{ label, direction: "Plain." }],
        ...(given.formFactor === undefined
          ? {}
          : { formFactor: given.formFactor }),
      },
      project,
      "",
    );
    return { assignment, formFactors };
  } catch (error) {
    if (error instanceof Error) return { refusal: error.message };
    throw error;
  }
}

describe("the built-in form factors", () => {
  test("each has rules and sizes, and the project value's description names it", () => {
    const all = formFactorFiles();
    expect(Object.keys(all)).toEqual(["phone-app", "watch-app", "web-app"]);
    for (const [name, files] of Object.entries(all)) {
      expect(files["FORM-FACTOR.md"]).toBeTruthy();
      Sizes.assert(JSON.parse(files["sizes.json"] ?? ""));
      expect(plugin.values[FORM_FACTOR].about).toContain(name);
    }
  });
});

describe("the files a designer starts with", () => {
  test("a watch app has its rules, its size and its look, and no starting files", async () => {
    const files = await seeded([{ is: "watch-app" }], "Workbench");
    console.log("watch-app .inputs:", Object.keys(files).sort().join(", "));
    expect(pathsIn(files, "start")).toEqual([]);
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/watch-app/FORM-FACTOR.md",
      "form-factor/watch-app/sizes.json",
    ]);
    expect(JSON.parse(files["form-factor/watch-app/sizes.json"] ?? "")).toEqual(
      [{ name: "watch", width: 198, height: 242 }],
    );
    expect(pathsIn(files, "theme")).toEqual([
      "theme/DESIGN.md",
      "theme/tokens.css",
    ]);
  });

  test("a web app starts from web-app's start folder", async () => {
    const files = await seeded([{ is: "web-app" }]);
    const folder = join(
      import.meta.dir,
      "../assets/form-factors/web-app/start",
    );
    const start = pathsIn(files, "start");
    console.log("web-app start:", start.join(", "));
    expect(start).toEqual([
      "start/DESIGN.md",
      "start/index.html",
      "start/styles.css",
      "start/tokens.css",
    ]);
    for (const path of start)
      expect(files[path]).toBe(
        await Bun.file(join(folder, path.slice("start/".length))).text(),
      );
  });

  test("a phone app gets the rules of its own platform alone", async () => {
    const files = await seeded([{ is: "phone-app", platform: "ios" }]);
    console.log("phone-app ios:", pathsIn(files, "form-factor").join(", "));
    expect(pathsIn(files, "start")).toEqual([]);
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/phone-app/FORM-FACTOR.md",
      "form-factor/phone-app/platforms/ios.md",
      "form-factor/phone-app/sizes.json",
    ]);
  });

  test("a project for two form factors gets both", async () => {
    const files = await seeded([{ is: "watch-app" }, { is: "web-app" }]);
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/watch-app/FORM-FACTOR.md",
      "form-factor/watch-app/sizes.json",
      "form-factor/web-app/FORM-FACTOR.md",
      "form-factor/web-app/sizes.json",
    ]);
    expect(files["start/index.html"]).toBeDefined();
  });
});

describe("a form factor written for the project", () => {
  test("seeds the designer's workspace beside a built-in one", async () => {
    const files = await designInputs("", {
      values: {
        ...OWN,
        [FORM_FACTOR]: [{ is: "mac-menu-bar" }, { is: "watch-app" }],
      },
      concept: { label: "Workbench" },
    });
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/mac-menu-bar/FORM-FACTOR.md",
      "form-factor/mac-menu-bar/sizes.json",
      "form-factor/watch-app/FORM-FACTOR.md",
      "form-factor/watch-app/sizes.json",
    ]);
    expect(files["form-factor/mac-menu-bar/FORM-FACTOR.md"]).toBe(
      MENU_BAR["FORM-FACTOR.md"],
    );
    expect(files["form-factor/mac-menu-bar/sizes.json"]).toBe(
      MENU_BAR["sizes.json"],
    );
    expect(pathsIn(files, "start")).toEqual([]);
  });

  test("starts a designer told to take its pictures at that form factor's size", async () => {
    const { assignment, refusal } = await started(OWN);
    expect(refusal).toBeUndefined();
    expect(assignment).toContain("What it is designed for: mac-menu-bar.");
    expect(assignment).toContain(
      "a PNG of each route at the first size in its form factor's sizes.json",
    );
    expect(assignment).not.toContain("1280");
  });

  test("is refused when its files are unusable or its name is taken", async () => {
    for (const [own, why] of [
      [{ "mac-menu-bar": { ...MENU_BAR, "sizes.json": "[]" } }, "sizes"],
      [{ "mac-menu-bar": { "sizes.json": "[]" } }, "FORM-FACTOR.md"],
      [{ "../escape": MENU_BAR }, "../escape"],
      [{ "web-app": MENU_BAR }, "the name of a built-in one"],
    ] as const) {
      const { refusal } = await started({ ...OWN, [OWN_FORM_FACTORS]: own });
      expect(refusal).toContain(OWN_FORM_FACTORS);
      expect(refusal).toContain(why);
    }
  });
});

describe("the designer's start", () => {
  test("steers a form factor that does not exist to the skill that writes one", async () => {
    const { refusal } = await started({
      ...OWN,
      [FORM_FACTOR]: [{ is: "desktop" }],
    });
    expect(refusal).toContain("there is no form factor desktop");
    expect(refusal).toContain("web-app, mac-menu-bar");
    expect(refusal).toContain("builder skills get create-form-factor");
    expect(refusal).toContain("builder files save --values values.json");
  });

  test("refuses a form factor that is missing or unknown, naming those there are", async () => {
    for (const value of [
      undefined,
      [],
      "watch-app",
      [{ is: "car-app" }],
      [{ is: "constructor" }],
      [{ is: "phone-app", platform: "symbian" }],
    ]) {
      const { refusal } = await started(
        value === undefined ? {} : { [FORM_FACTOR]: value },
      );
      console.log(JSON.stringify(value), "->", refusal);
      expect(refusal).toContain(
        "phone-app (platforms: android, ios), watch-app, web-app",
      );
    }
  });

  test("still refuses a label with no theme, since a form factor is no brand", async () => {
    const { refusal } = await started(
      { [FORM_FACTOR]: [{ is: "watch-app" }] },
      "Quiet ledger",
    );
    expect(refusal).toContain("Quiet ledger has no theme");
  });

  test("a watch app's assignment has none of the web page's instructions", async () => {
    const { assignment } = await started({
      [FORM_FACTOR]: [{ is: "watch-app" }],
    });
    expect(assignment).toContain("watch-app");
    expect(assignment).not.toContain(".inputs/start/");
    expect(assignment).not.toContain("example.html");
    expect(assignment).not.toContain("1280");
  });
});

describe("a design for each form factor", () => {
  const BOTH = {
    [FORM_FACTOR]: [{ is: "phone-app", platform: "ios" }, { is: "watch-app" }],
  };
  const PHONE = { title: "Workbench", formFactors: ["phone-app"] };
  const WHOLE = { title: "Workbench", formFactors: ["phone-app", "watch-app"] };

  test("a call that does not say which is steered to one run for each", async () => {
    for (const given of [{}, { onFile: [PHONE] }]) {
      const { refusal } = await started(BOTH, "Workbench", given);
      expect(refusal).toContain("phone-app and watch-app");
      expect(refusal).toContain("mockup once for each");
      expect(refusal).toContain('"formFactor": "phone-app" or "watch-app"');
    }
    const { refusal } = await started(BOTH, "Workbench", {
      formFactor: "web-app",
    });
    expect(refusal).toContain("web-app is not one of the project's");
  });

  test("the one it names is all its designer is given", async () => {
    const watch = await started(BOTH, "Workbench", { formFactor: "watch-app" });
    expect(watch.formFactors).toEqual(["watch-app"]);
    expect(watch.assignment).toContain("What it is designed for: watch-app.");
    expect(watch.assignment).toContain("The project is also for phone-app,");
    const files = await designInputs("", {
      values: BOTH,
      concept: { label: "Workbench", formFactors: ["watch-app"] },
    });
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/watch-app/FORM-FACTOR.md",
      "form-factor/watch-app/sizes.json",
    ]);
  });

  test("another form factor's design neither holds it back nor is one to compare", async () => {
    for (const given of [{ onFile: [PHONE] }, { atWork: [PHONE] }])
      for (const label of ["Workbench", "Friendly"]) {
        const watch = { ...given, formFactor: "watch-app" };
        expect((await started(BOTH, label, watch)).refusal).toBeUndefined();
      }
    const phone = { atWork: [PHONE], formFactor: "phone-app" };
    expect((await started(BOTH, "Workbench", phone)).refusal).toContain(
      "already designing",
    );
    const other = { onFile: [PHONE], formFactor: "phone-app" };
    expect((await started(BOTH, "Friendly", other)).refusal).toContain(
      "is a new name",
    );
  });

  test("a design already made for both is changed whole, by its label alone", async () => {
    for (const formFactor of [undefined, "phone-app"]) {
      const { assignment, formFactors } = await started(BOTH, "Workbench", {
        onFile: [WHOLE],
        ...(formFactor === undefined ? {} : { formFactor }),
      });
      expect(formFactors).toEqual(["phone-app", "watch-app"]);
      expect(assignment).toContain("phone-app on ios, watch-app.");
      expect(assignment).not.toContain("The project is also for");
    }
  });

  test("a project for one form factor is asked nothing and told nothing new", async () => {
    const values = { [FORM_FACTOR]: [{ is: "watch-app" }] };
    const plain = await started(values);
    expect(plain.refusal).toBeUndefined();
    expect(plain.formFactors).toBeUndefined();
    expect(plain.assignment).not.toContain("The project is also for");
    expect(
      (await started(values, "Workbench", { formFactor: "watch-app" }))
        .assignment,
    ).toBe(plain.assignment ?? "");
  });
});

test("the refusal's own command saves a form factor a designer starts from", async () => {
  const { refusal } = await started({});
  const command = refusal?.split("\n").at(-1) ?? "";
  const [write, save] = command.split(" > values.json && ");
  expect(save).toBe("builder files save --values values.json");
  const run = Bun.spawnSync(["sh", "-c", write ?? ""]);
  const values = JSON.parse(run.stdout.toString()) as Record<string, unknown>;
  expect(values).toEqual({
    [FORM_FACTOR]: [{ is: "phone-app", platform: "ios" }],
  });
  expect((await started(values)).assignment).toContain("phone-app on ios");
});
