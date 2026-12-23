import { expect, spyOn, test } from "bun:test";
import { defineRemoval, type RemovalRead } from "@corbits-builder/plugin";
import {
  CATALOG,
  isDirectorPlugin,
  type Catalog,
  type InstalledDirectorPlugin,
} from "../plugins/catalog.ts";
import type { ProjectData } from "./project-types.ts";
import { approvedValues, removalBlockers } from "./removal.ts";

const DATA: ProjectData = {
  artifacts: [],
  values: { secret: "s3" },
  plan: null,
  following: [],
  runs: [],
  rules: [],
};

const [first, second, third] = CATALOG.plugins.filter(isDirectorPlugin);

/** The catalog with these checks in place of what its first plugins declare. */
function catalogOf(
  ...checks: ((read: RemovalRead) => string | undefined)[]
): Catalog {
  const plugins = [first, second, third].flatMap(
    (plugin, at): InstalledDirectorPlugin[] => {
      const check = checks[at];
      if (plugin === undefined || check === undefined) return [];
      const removal = defineRemoval({
        preRemovalCheck: (read) => {
          const statement = check(read);
          return statement === undefined
            ? { safe: true }
            : { safe: false, blockers: [{ statement }] };
        },
      });
      return [{ ...plugin, removal }];
    },
  );
  return { ...CATALOG, plugins };
}

test("every installed plugin is asked, one that is turned off too", () => {
  const catalog = catalogOf(
    (read) => `Holds ${String(read.value("secret"))}.`,
    () => undefined,
    (read) => `Kept at ${String(read.setting("place"))}.`,
  );
  const blockers = removalBlockers(catalog, DATA, {
    [third?.builder.handle ?? ""]: {
      enabled: false,
      values: { place: "home" },
    },
  });
  expect(blockers.map(({ plugin, statement }) => [plugin, statement])).toEqual([
    [first?.builder.handle ?? "", "Holds s3."],
    [third?.builder.handle ?? "", "Kept at home."],
  ]);
});

test("a check that throws blocks the removal and leaves the others asked", () => {
  const stderr = spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    const catalog = catalogOf(
      () => {
        throw new Error("no such value");
      },
      () => "Still there.",
    );
    expect(
      removalBlockers(catalog, DATA, {}).map(({ statement }) => statement),
    ).toEqual([
      `${first?.label ?? ""} could not check this project.`,
      "Still there.",
    ]);
  } finally {
    stderr.mockRestore();
  }
});

test("a key names its plugin and exactly what it states", () => {
  const keys = (statement: string) =>
    removalBlockers(
      catalogOf(
        () => statement,
        () => statement,
      ),
      DATA,
      {},
    ).map(({ key }) => key);
  const [one, other] = keys("Up.");
  expect(one).not.toBe(other);
  expect(keys("Up.")).toEqual([one ?? "", other ?? ""]);
  expect(keys("Moved.")).not.toContain(one ?? "");
});

test("an approval that strays from its values, or changes what was shown, is refused", () => {
  const stderr = spyOn(process.stderr, "write").mockReturnValue(true);
  const approvedWith = (saves: Record<string, string | null>) => {
    if (first === undefined) throw new Error("no plugin is installed");
    const removal = defineRemoval({
      preRemovalCheck: (read) => ({
        safe: false,
        blockers: [
          {
            statement: `Holds ${String(read.value("secret"))}.`,
            preRemovalAction: {
              plugin: "host",
              action: "remove",
              title: "Take down",
            },
          },
        ],
      }),
      approval: {
        writes: ["secret", "agreed"],
        onApprove: () => saves,
        onCancel: () => ({}),
      },
    });
    const catalog = { ...CATALOG, plugins: [{ ...first, removal }] };
    return approvedValues(
      catalog,
      DATA,
      {},
      removalBlockers(catalog, DATA, {}),
    );
  };
  try {
    expect(approvedWith({ agreed: "yes" })).toEqual({
      values: { agreed: "yes" },
    });
    const failed = { failed: first?.label ?? "" };
    expect(approvedWith({ other: "yes" })).toEqual(failed);
    expect(approvedWith({ secret: null })).toEqual(failed);
  } finally {
    stderr.mockRestore();
  }
});
