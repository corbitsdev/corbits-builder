import { expect, test } from "bun:test";
import type { SpecialistBuilder, Starter } from "@corbits-builder/plugin";
import { loadCatalog, type Host } from "./catalog.ts";
import type { Found } from "./folder.ts";

const host: Host = {
  facts: new Set(),
  preferences: new Set(),
  settings: new Map([
    ["shared", { label: "Shared", hint: "General work", tier: "medium" }],
  ]),
  budgets: new Map([["shared", { maxOutputTokens: 1000 }]]),
};
const role = {
  name: "worker",
  label: "Worker",
  model: "shared",
  limits: "shared",
  tools: [],
  buildsFrom: [],
  status: { working: "Working", done: "Done" },
};
const starter: Starter = {
  check: () => undefined,
  reads: [],
  run: async () => ({ runs: [], notStarted: [] }),
};

function specialist(
  handle: string,
  declarations: Partial<SpecialistBuilder>,
  exported: unknown = starter,
): Found {
  return {
    folder: handle,
    manifest: {
      name: `@test/${handle}`,
      version: "1.0.0",
      builder: {
        handle,
        runs: "specialist",
        groups: ["work"],
        when: "Work is needed",
        unless: "Work is done",
        actions: {},
        ...declarations,
      },
    },
    has: async () => true,
    module: async () => exported,
    text: async () => "Guidance",
    files: async () => ({ "README.md": "Starter" }),
  };
}

test("specialist registration preserves duplicate errors and the first declaration checked", async () => {
  const appStarter = {
    about: "An app",
    folder: "starter",
    setup: "install",
    setupFailed: "Installation failed",
    checks: ["test"],
  };
  const cases: { declarations: Partial<SpecialistBuilder>; error: string }[] = [
    {
      declarations: { starters: { worker: "./starter.ts" } },
      error: "second starts worker, which another starter starts too",
    },
    {
      declarations: { roles: [role] },
      error: "@test/second's role worker is declared by another plugin too",
    },
    {
      declarations: { appStarters: { app: appStarter, other: appStarter } },
      error: "@test/second's starter app is declared by another plugin too",
    },
    {
      declarations: {
        roles: [role],
        packages: { worker: { entry: "./workflow.ts" } },
      },
      error: "@test/second's role worker is declared by another plugin too",
    },
  ];
  for (const { declarations, error } of cases)
    await expect(
      loadCatalog(
        [specialist("first", declarations), specialist("second", declarations)],
        host,
      ),
    ).rejects.toThrow(new Error(error));
});

test("role registration preserves model, budget and preference errors", async () => {
  for (const { declaration, error } of [
    {
      declaration: { ...role, model: "missing" },
      error: "@test/first's role worker runs on missing, no model setting",
    },
    {
      declaration: { ...role, limits: "missing" },
      error: "@test/first's role worker has limits missing, no output budget",
    },
    {
      declaration: { ...role, preferences: ["missing"] },
      error: "@test/first's role worker reads missing, no preference",
    },
  ])
    await expect(
      loadCatalog([specialist("first", { roles: [declaration] })], host),
    ).rejects.toThrow(new Error(error));
});

test("starter validation rejects malformed and callable exports with the existing error", async () => {
  for (const exported of [
    null,
    {},
    { ...starter, reads: "instruction" },
    { ...starter, run: undefined },
    Object.assign(() => {}, starter),
  ])
    await expect(
      loadCatalog(
        [
          specialist(
            "first",
            { starters: { worker: "./starter.ts" } },
            exported,
          ),
        ],
        host,
      ),
    ).rejects.toThrow(
      new Error(
        "first's starter ./starter.ts has no starter as its default export",
      ),
    );
  await expect(
    loadCatalog(
      [specialist("first", { starters: { worker: "./starter.ts" } })],
      host,
    ),
  ).resolves.toBeDefined();
});
