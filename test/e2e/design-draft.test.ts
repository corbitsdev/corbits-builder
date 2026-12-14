import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { seedTokenSet } from "@corbits-builder/hub/artifacts/design-tweaks";
import { MAX_DESIGN_BYTES } from "@corbits-builder/hub/config/design";
import { customProperties } from "@corbits-builder/schemas/stylesheet";
import { startInProcessHub } from "./support/in-process-hub.ts";

const color = (hex: string) => ({
  $type: "color",
  $value: {
    colorSpace: "srgb",
    components: [1, 3, 5].map(
      (start) => parseInt(hex.slice(start, start + 2), 16) / 255,
    ),
  },
});

const tokenValues = (card: string) => ({
  "design.tokens": {
    custom: {
      $description: "The person's own",
      color: {
        light: { primary: color("#222222"), card: color(card) },
      },
    },
  },
  "design.theme": "custom",
});

const MADE_IN = seedTokenSet(
  ":root {\n  --primary: #111111;\n  --card: #aaaaaa;\n}\n",
  tokenValues("#aaaaaa"),
  { sets: "design.tokens", use: "design.theme" },
);

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

// Records the concept a designer run works on, as execute records it on the run's action row.
const conceive = (runId: string, label: string) =>
  hub.db.execute(
    sql`update run_action set concept = ${label} where run_id = ${runId}`,
  );

const Refusal = type({ code: "string", details: "object" });

// The code and details of the hub's refusal the work ends in.
async function refusal(work: Promise<unknown>) {
  try {
    await work;
  } catch (error) {
    const { code, details } = Refusal.assert(error);
    return { code, details: JSON.stringify(details) };
  }
  throw new Error("expected a refusal");
}

// The draft a running designer run of concept Calm reads as its previous one, in a project whose
// concept option is filed with a look the person saved, and whose earlier Calm designer runs are
// given oldest first, each with the draft it left on disk, if any. The option is filed a minute
// after the earlier runs ended, or with optionFiled "before", a minute before. The option was made
// in a set of design tokens with card #aaaaaa, as was each earlier draft. card, when given, is the
// card of the set in use now. label is the running designer's concept.
async function previousDraft(
  earlier: readonly { running?: boolean; left?: string }[],
  optionFiled: "after" | "before" = "after",
  card?: string,
  label = "Calm",
) {
  const seeded = await hub.seedProject("Design draft");
  const { projectId, person, path } = seeded;
  // The coordinator the hub tells of the saved look.
  await hub.seedCoordinator(seeded);
  const { artifacts } = hub.features();
  if (card)
    await hub.call("POST", `${path}/values`, {
      values: tokenValues(card),
    });
  // The Calm designer run that filed the option, as its submission files one.
  const filer = await hub.seedRun(person, "designer", true);
  await conceive(filer.id, "Calm");
  const { artifact: option } = await artifacts.write(
    { kind: "run", id: filer.id, tenantId: person.tenantId },
    projectId,
    {
      kind: "design_option",
      title: "Calm",
      content: JSON.stringify({
        files: {
          "DESIGN.md": "# Calm\n",
          "designs/index.html": "<main>Calm</main>\n",
          "designs/styles.css": MADE_IN,
        },
      }),
    },
  );
  await hub.call("POST", `${path}/design-tweaks`, {
    concept: "Calm",
    tokens: { primary: "#336699" },
  });
  const runs = [];
  for (const { running, left } of earlier) {
    const run = await hub.seedRun(person, "designer", running);
    if (left) {
      if (run.workspace === undefined)
        throw new Error("a designer run has no workspace");
      const builder = join(run.workspace, ".builder");
      await mkdir(join(builder, "designs"), { recursive: true });
      await writeFile(join(builder, "DESIGN.md"), `# ${left}\n`);
      await writeFile(
        join(builder, "designs", "index.html"),
        `<main>${left}</main>\n`,
      );
      await writeFile(join(builder, "designs", "styles.css"), MADE_IN);
    }
    runs.push(run);
  }
  const shift = optionFiled === "after" ? 1 : -1;
  await hub.db.execute(
    sql`update artifact_version set created_at = now() + ${shift} * interval '1 minute' where artifact_id = ${option.artifactId}`,
  );
  const designer = await hub.seedRun(person, "designer", true);
  for (const run of runs) await conceive(run.id, "Calm");
  await conceive(designer.id, label);
  return artifacts.previousDesignDraft(
    { kind: "run", id: designer.id, tenantId: person.tenantId },
    projectId,
  );
}

// The filed option's DESIGN.md, and whether the draft carries the look the person saved.
const optionWithSavedLook = { "DESIGN.md": "# Calm\n", saved: true };
test.each([
  {
    scenario: "the newest earlier run's draft while that run is live",
    earlier: [{ running: true, left: "Live" }],
    optionFiled: "after" as const,
    expected: { "DESIGN.md": "# Live\n", saved: false },
  },
  {
    scenario:
      "the newest earlier run's draft over an option filed before it ended",
    earlier: [{ left: "Closed" }],
    optionFiled: "before" as const,
    expected: { "DESIGN.md": "# Closed\n", saved: false },
  },
  {
    scenario: "the option filed after the newest earlier run ended",
    earlier: [{ left: "Closed" }],
    optionFiled: "after" as const,
    expected: optionWithSavedLook,
  },
  {
    scenario: "the option when the newest earlier run left no draft",
    earlier: [{}],
    optionFiled: "after" as const,
    expected: optionWithSavedLook,
  },
])(
  "a design dispatched again continues from $scenario",
  async ({ earlier, optionFiled, expected }) => {
    const draft = await previousDraft(earlier, optionFiled);
    expect({
      "DESIGN.md": draft.files["DESIGN.md"],
      saved: Boolean(
        draft.files["designs/styles.css"]?.includes("--primary: #336699"),
      ),
    }).toEqual(expected);
  },
  60_000,
);

test.each([
  {
    scenario: "the set it was made in",
    earlier: [],
    card: "#aaaaaa",
    screens: "Calm",
    primary: "#336699",
  },
  {
    scenario: "another set chosen since",
    earlier: [],
    card: "#bbbbbb",
    screens: "Calm",
    primary: "#222222",
  },
  {
    scenario: "another set chosen since, from a later round's draft",
    earlier: [{ left: "Later" }],
    card: "#bbbbbb",
    screens: "Later",
    primary: "#222222",
  },
])(
  "a design continued in $scenario keeps the $screens screens with primary $primary",
  async ({ earlier, card, screens, primary }) => {
    const draft = await previousDraft(earlier, "before", card);
    expect(draft.files["designs/index.html"]).toBe(`<main>${screens}</main>\n`);
    expect(
      customProperties(draft.files["designs/styles.css"]!, ":root")?.get(
        "primary",
      ),
    ).toBe(primary);
  },
  60_000,
);

test("with Calm filed, a Bold concept to compare continues no draft", async () => {
  await expect(previousDraft([], "after", "#bbbbbb", "Bold")).rejects.toThrow(
    "design_draft_not_found",
  );
});

test("the hub files a design at the byte limit, rejects one byte more, and keeps the text-document cap", async () => {
  const continued = await previousDraft(
    [{ left: "é".repeat(160_000) }],
    "before",
  );
  expect(Buffer.byteLength(continued.files["DESIGN.md"]!)).toBeGreaterThan(
    256 * 1024,
  );
  // Two files of half the limit each, so their markup tips the draft over it.
  await expect(
    previousDraft([{ left: "é".repeat(MAX_DESIGN_BYTES / 4) }], "before"),
  ).rejects.toThrow("design_draft_too_large");
  const { projectId, person } = await hub.seedProject("Design size");
  const { artifacts } = hub.features();
  const write = (kind: string, title: string, content: string) =>
    artifacts.write(
      { kind: "person", id: person.userId, tenantId: person.tenantId },
      projectId,
      { kind, title, content },
    );
  const files = {
    "DESIGN.md": "# Design",
    "designs/index.html": "<main>Design</main>",
    "designs/data.txt": "",
  };
  const remaining =
    MAX_DESIGN_BYTES - Buffer.byteLength(JSON.stringify({ files }));
  files["designs/data.txt"] =
    "é".repeat(Math.floor(remaining / 2)) + "x".repeat(remaining % 2);
  const written = await write("design", "Large", JSON.stringify({ files }));
  expect(written.artifact.version).toBe(1);
  files["designs/data.txt"] += "x";
  const refused = await refusal(
    write("design", "Too large", JSON.stringify({ files })),
  );
  expect(refused.code).toBe("design_too_large");
  expect(refused.details).toContain(
    `designs/data.txt (${remaining + 1} bytes)`,
  );
  expect(
    (
      await refusal(
        write("problem_brief", "Too long", "x".repeat(256 * 1024 + 1)),
      )
    ).code,
  ).toBe("invalid_artifact_write");
}, 60_000);

test("the hub files a design again only when its content changed", async () => {
  const { projectId, person } = await hub.seedProject("Design versions");
  const { artifacts } = hub.features();
  const file = async (heading: string) =>
    (
      await artifacts.write(
        { kind: "person", id: person.userId, tenantId: person.tenantId },
        projectId,
        {
          kind: "design",
          title: "Design",
          content: JSON.stringify({
            files: {
              "DESIGN.md": heading,
              "designs/index.html": "<main>Design</main>",
            },
          }),
        },
      )
    ).artifact.version;
  const first = await file("# One");
  expect(await file("# One")).toBe(first);
  expect(await file("# Two")).toBe(first + 1);
});
