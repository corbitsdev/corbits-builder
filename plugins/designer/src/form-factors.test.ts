import { describe, expect, test } from "bun:test";
import type { StarterProject } from "@corbits-builder/plugin";
import plugin from "../plugin.ts";
import { DesignSize } from "@corbits-builder/schemas/artifact";
import {
  FORM_FACTOR,
  formFactorKey,
  type FormFactorChoice,
} from "@corbits-builder/schemas/form-factor";
import {
  NO_FORM_FACTOR,
  OWN_FORM_FACTORS,
  type NoFormFactor,
} from "./form-factors.ts";
import designInputs from "./inputs.ts";
import { formFactorFiles } from "./skills.ts";
import { designerStart } from "./start.ts";

const MENU_BAR = {
  "FORM-FACTOR.md": "# Mac menu bar\n\nA panel that drops from the menu bar.\n",
  "sizes.json": '[{ "name": "panel", "width": 320, "height": 400 }]\n',
};
const OWN = {
  [FORM_FACTOR]: [{ is: "mac-menu-bar" }],
  [OWN_FORM_FACTORS]: { "mac-menu-bar": MENU_BAR },
};

/** The files a designer gets in a project for these form factors, for the first of them. */
const seeded = (
  saved: readonly [FormFactorChoice, ...FormFactorChoice[]],
  values = {},
) =>
  designInputs("", {
    values: { ...values, [FORM_FACTOR]: saved },
    concept: { label: "Workbench", formFactors: [formFactorKey(saved[0])] },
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
  given: {
    formFactor?: string;
    platform?: string;
    onFile?: OnFile[];
    atWork?: OnFile[];
    whenNone?: NoFormFactor;
  } = {},
) {
  let assignment = "";
  let formFactors: readonly string[] | undefined;
  let together: (string | undefined)[] | undefined;
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: async () => ({
      facts: new Set(["filed:product_requirements"]),
      personFacts: new Set(),
      approvalGates: { design: true, build: true },
      artifacts: (given.onFile ?? []).map((item) => ({
        artifactId: `a-${item.title}`,
        kind: "design_option",
        version: 1,
        filedAt: "2026-01-01T00:00:00.000Z",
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
    startTogether: async (run) => {
      together = run.concepts.map((concept) => concept.formFactors?.join());
      return run.concepts.map((_, index) => ({ runId: `run-${index}` }));
    },
  };
  try {
    await designerStart(given.whenNone ?? NO_FORM_FACTOR).run(
      { workflow: "designer" },
      {
        instruction: "Design it.",
        lookIdeas: "Left to us.",
        concepts: [{ label, direction: "Plain." }],
        ...(given.formFactor === undefined
          ? {}
          : { formFactor: given.formFactor }),
        ...(given.platform === undefined ? {} : { platform: given.platform }),
      },
      project,
      "",
    );
    return { assignment, formFactors, together };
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
      DesignSize.array()
        .atLeastLength(1)
        .assert(JSON.parse(files["sizes.json"] ?? ""));
      expect(plugin.values[FORM_FACTOR].about).toContain(name);
    }
  });
});

describe("the files a designer starts with", () => {
  test("a watch app has its rules, its size and its look, and no starting files", async () => {
    const files = await seeded([{ is: "watch-app" }]);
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
    const start = pathsIn(files, "start");
    expect(start).toEqual([
      "start/DESIGN.md",
      "start/index.html",
      "start/styles.css",
      "start/tokens.css",
    ]);
  });

  test("a phone app gets the rules of its own platform alone", async () => {
    const files = await seeded([{ is: "phone-app", platform: "ios" }]);
    expect(pathsIn(files, "start")).toEqual([]);
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/phone-app/FORM-FACTOR.md",
      "form-factor/phone-app/platforms/ios.md",
      "form-factor/phone-app/sizes.json",
    ]);
  });
});

describe("a form factor written for the project", () => {
  test("seeds the designer's workspace", async () => {
    const files = await seeded([{ is: "mac-menu-bar" }], OWN);
    expect(pathsIn(files, "form-factor")).toEqual([
      "form-factor/mac-menu-bar/FORM-FACTOR.md",
      "form-factor/mac-menu-bar/sizes.json",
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
  test("refuses a form factor that is missing or unknown, naming those there are", async () => {
    for (const value of [undefined, [{ is: "car-app" }]]) {
      const { refusal } = await started(
        value === undefined ? {} : { [FORM_FACTOR]: value },
        "Workbench",
        { whenNone: "ask" },
      );
      expect(refusal).toContain(
        "phone-app (platforms: android, ios), watch-app, web-app",
      );
      expect(refusal).toContain("builder skills get create-form-factor");
    }
  });

  test("with none saved it makes a web design, unless the call names a form factor", async () => {
    expect(NO_FORM_FACTOR).toBe("as main");
    const web = await started({});
    expect(web.refusal).toBeUndefined();
    expect(web.formFactors).toBeUndefined();
    expect(web.assignment).not.toContain("form-factor");
    expect(web.assignment).toContain("a PNG of each route at 1280x800");
    const named = await started({}, "Workbench", { formFactor: "phone-app" });
    expect(named.refusal).toContain(
      "phone-app (platforms: android, ios), watch-app, web-app",
    );
    expect(named.refusal).toContain("builder files save --values values.json");
  });

  test("a refusal about platforms says what is allowed, with the value to copy", async () => {
    const save = (value: unknown) =>
      `Save it with this command:\necho '${JSON.stringify({ [FORM_FACTOR]: value })}' > values.json && builder files save --values values.json`;
    const two = [
      { is: "phone-app", platform: "ios" },
      { is: "phone-app", platform: "android" },
    ];
    for (const [value, why, corrected] of [
      [
        [{ is: "watch-app", platform: "watchos" }],
        'watch-app takes no platform: save {"is":"watch-app"}.',
        [{ is: "watch-app" }],
      ],
      [
        [
          { is: "phone-app", platforms: ["ios", "android"] },
          { is: "watch-app" },
        ],
        'one platform per entry; for two platforms save two entries: {"is":"phone-app","platform":"ios"}, {"is":"phone-app","platform":"android"}.',
        [...two, { is: "watch-app" }],
      ],
      [
        { is: "phone-app", platform: ["ios", "android"] },
        "one platform per entry;",
        two,
      ],
    ] as const) {
      const { refusal } = await started({ [FORM_FACTOR]: value });
      expect(refusal).toContain(why);
      expect(refusal).toContain(save(corrected));
      expect(refusal).not.toContain("changed to fit");
    }
    const unknown = await started({
      [FORM_FACTOR]: [{ is: "phone-app", platform: "symbian" }],
    });
    expect(unknown.refusal).toContain(
      "phone-app has no platform symbian: use ios or android.",
    );
    expect(unknown.refusal).toContain("changed to fit");
  });

  test("an entry picks the size its design is made and pictured at first", async () => {
    const values = { [FORM_FACTOR]: [{ is: "web-app", size: "phone" }] };
    const files = await seeded([{ is: "web-app", size: "phone" }]);
    const sizes = [
      { name: "phone", width: 390, height: 844 },
      { name: "desktop", width: 1280, height: 800 },
    ];
    expect(JSON.parse(files["form-factor/web-app/sizes.json"] ?? "")).toEqual(
      sizes,
    );
    expect(JSON.parse(files["form-factor.json"] ?? "")).toEqual([
      { is: "web-app", sizes },
    ]);
    const { assignment, formFactors } = await started(values);
    expect(formFactors).toEqual(["web-app"]);
    expect(assignment).toContain("web-app (made for its phone size first");

    for (const [entry, why] of [
      [
        { is: "web-app", platform: "phone" },
        'web-app takes no platform. Its sizes are desktop, phone. For a phone-first web app save {"is":"web-app","size":"phone"}.',
      ],
      [
        { is: "web-app", size: "tablet" },
        "web-app has no size tablet: use desktop or phone.",
      ],
    ] as const) {
      const { refusal } = await started({ [FORM_FACTOR]: [entry] });
      expect(refusal).toContain(why);
    }
    const twice = await started({
      [FORM_FACTOR]: [{ is: "web-app" }, { is: "web-app", size: "phone" }],
    });
    expect(twice.refusal).toContain("listed twice with different sizes");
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
  const PHONE = { title: "Workbench", formFactors: ["phone-app/ios"] };

  test("a call that does not say which starts one for each that has none", async () => {
    const WATCH = { title: "Workbench", formFactors: ["watch-app"] };
    for (const [given, keys] of [
      [{}, ["phone-app/ios", "watch-app"]],
      [{ onFile: [PHONE] }, ["watch-app"]],
      [{ atWork: [PHONE] }, ["watch-app"]],
    ] as [Parameters<typeof started>[2], string[]][])
      expect((await started(BOTH, "Workbench", given)).together).toEqual(keys);
    for (const [given, why] of [
      [
        { onFile: [PHONE, WATCH] },
        'adding "formFactor": "phone-app" or "formFactor": "watch-app" to the input',
      ],
      [{ onFile: [PHONE], atWork: [WATCH] }, "is already designing"],
    ] as [Parameters<typeof started>[2], string][])
      expect((await started(BOTH, "Workbench", given)).refusal).toContain(why);
    const { refusal } = await started(BOTH, "Workbench", {
      formFactor: "web-app",
    });
    expect(refusal).toContain("web-app is not one of the project's");
  });

  test("the one it names is all its designer is given", async () => {
    const watch = await started(BOTH, "Workbench", { formFactor: "watch-app" });
    expect(watch.formFactors).toEqual(["watch-app"]);
    expect(watch.assignment).toContain("What it is designed for: watch-app.");
    expect(watch.assignment).toContain(
      "The project is also for phone-app on ios,",
    );
    const files = await seeded([
      { is: "watch-app" },
      { is: "phone-app", platform: "ios" },
    ]);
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

  test("one form factor on two platforms is two designs, so a call names the platform", async () => {
    const values = {
      [FORM_FACTOR]: [
        { is: "phone-app", platform: "ios" },
        { is: "phone-app", platform: "android" },
      ],
    };
    const bare = await started(values, "Workbench", {
      formFactor: "phone-app",
    });
    expect(bare.refusal).toContain(
      '"formFactor": "phone-app", "platform": "ios" or "formFactor": "phone-app", "platform": "android"',
    );
    const android = await started(values, "Workbench", {
      formFactor: "phone-app",
      platform: "android",
      onFile: [PHONE],
      atWork: [PHONE],
    });
    expect(android.formFactors).toEqual(["phone-app/android"]);
    expect(android.assignment).toContain("designed for: phone-app on android.");
    expect(android.assignment).toContain("also for phone-app on ios,");
    const mixed = await started({
      [FORM_FACTOR]: [
        { is: "phone-app" },
        { is: "phone-app", platform: "ios" },
      ],
    });
    expect(mixed.refusal).toContain("has a platform and another has none");
  });

  test("a design is changed by its label, or by its whole title on file", async () => {
    const values = {
      [FORM_FACTOR]: [{ is: "phone-app", platform: "ios" }, { is: "web-app" }],
    };
    const onFile = [
      {
        title: "Workbench — Phone app (iOS)",
        formFactors: ["phone-app/ios"],
      },
    ];
    for (const label of ["Workbench", "Workbench — Phone app (iOS)"]) {
      const { refusal, formFactors } = await started(values, label, {
        formFactor: "phone-app",
        onFile,
      });
      expect(refusal).toBeUndefined();
      expect(formFactors).toEqual(["phone-app/ios"]);
    }
  });

  test("a project for one form factor is asked nothing and told nothing new", async () => {
    const values = { [FORM_FACTOR]: [{ is: "watch-app" }] };
    const plain = await started(values);
    expect(plain.refusal).toBeUndefined();
    expect(plain.formFactors).toEqual(["watch-app"]);
    expect(plain.assignment).not.toContain("The project is also for");
    expect(
      (await started(values, "Workbench", { formFactor: "watch-app" }))
        .assignment,
    ).toBe(plain.assignment ?? "");
  });
});
