import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createArtifact } from "@corbits/artifacts";
import { toolConsumer } from "@intx/authz";
import { createNoopCredentialCipher } from "@intx/crypto";
import { createRunTokenStore } from "@intx/db";
import { grant } from "@intx/db/schema";
import type { DesignDraft } from "@corbits-builder/schemas/artifact";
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

// The draft a running designer run of concept Calm reads as its previous one, in a project whose
// concept option is filed with a look the person saved, and whose earlier Calm designer runs are
// given oldest first, each with the draft it left on disk, if any. An ended run ended a minute
// ago, so the option was filed after it unless it is moved further back. The option was made in a
// set of design tokens with card #aaaaaa, as was each earlier draft. card, when given, is the card
// of the set in use now. label is the running designer's concept.
async function previousDraft(
  earlier: readonly { running?: boolean; left?: string }[],
  optionMinutes = 0,
  card?: string,
  label = "Calm",
) {
  const { projectId, person, path } = await hub.seedProject("Design draft");
  if (card)
    await hub.call("POST", `${path}/values`, {
      values: tokenValues(card),
    });
  const option = await hub.db.transaction((tx) =>
    createArtifact(tx, {
      scope: person,
      ownerPrincipalId: person.principalId,
      kind: "design_option",
      title: "Calm",
      content: JSON.stringify({
        files: {
          "DESIGN.md": "# Calm\n",
          "designs/index.html": "<main>Calm</main>\n",
          "designs/styles.css": MADE_IN,
        },
      }),
      source: { origin: "manual" },
    }),
  );
  await hub.call("POST", `${path}/design-tweaks`, {
    concept: "Calm",
    tokens: { primary: "#336699" },
  });
  await hub.db.execute(
    sql`update artifacts.artifact_version set created_at = created_at + ${optionMinutes} * interval '1 minute' where artifact_id = ${option.id}`,
  );
  const runs = [];
  for (const { running, left } of earlier) {
    const run = await hub.seedRun(person, "designer", running);
    if (left) {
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
  const designer = await hub.seedRun(person, "designer", true);
  for (const run of runs)
    await hub.db.execute(
      sql`insert into sb_design_concept (run_id, tenant_id, project_id, label, direction) values (${run.id}, ${person.tenantId}, ${projectId}, 'Calm', 'Soft and quiet')`,
    );
  await hub.db.execute(
    sql`insert into sb_design_concept (run_id, tenant_id, project_id, label, direction) values (${designer.id}, ${person.tenantId}, ${projectId}, ${label}, 'Soft and quiet')`,
  );
  await hub.db.insert(grant).values({
    id: randomUUID(),
    tenantId: person.tenantId,
    principalId: designer.principalId,
    resource: `sb-project:${projectId}`,
    action: "read",
    effect: "allow",
    origin: "system",
  });
  const tokens = createRunTokenStore({
    db: hub.db,
    cipher: createNoopCredentialCipher(),
  });
  await tokens.mintIfAbsent(
    { principalId: designer.principalId, consumers: [toolConsumer("draft")] },
    hub.db,
  );
  const [delivery] = await tokens.loadDelivery(designer.principalId);
  return hub.json<DesignDraft>(
    hub.call("GET", `${path}/design-draft/previous`, undefined, {
      authorization: `Bearer ${delivery!.token}`,
    }),
  );
}

// The filed option's DESIGN.md, and whether the draft carries the look the person saved.
const optionWithSavedLook = { "DESIGN.md": "# Calm\n", saved: true };
test.each([
  {
    scenario: "the newest earlier run's draft while that run is live",
    earlier: [{ running: true, left: "Live" }],
    optionMinutes: 0,
    expected: { "DESIGN.md": "# Live\n", saved: false },
  },
  {
    scenario:
      "the newest earlier run's draft over an option filed before it ended",
    earlier: [{ left: "Closed" }],
    optionMinutes: -2,
    expected: { "DESIGN.md": "# Closed\n", saved: false },
  },
  {
    scenario: "the option filed after the newest earlier run ended",
    earlier: [{ left: "Closed" }],
    optionMinutes: 0,
    expected: optionWithSavedLook,
  },
  {
    scenario:
      "the option once the newest earlier run's workspace is gone, over an older run's draft",
    earlier: [{ left: "Stale" }, {}],
    optionMinutes: 0,
    expected: optionWithSavedLook,
  },
])(
  "a design dispatched again continues from $scenario",
  async ({ earlier, optionMinutes, expected }) => {
    const draft = await previousDraft(earlier, optionMinutes);
    expect({
      "DESIGN.md": draft.files["DESIGN.md"],
      saved: Boolean(
        draft.files["designs/styles.css"]?.includes("--primary: #336699"),
      ),
    }).toEqual(expected);
  },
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
    const draft = await previousDraft(earlier, -2, card);
    expect(draft.files["designs/index.html"]).toBe(`<main>${screens}</main>\n`);
    expect(
      customProperties(draft.files["designs/styles.css"]!, ":root")?.get(
        "primary",
      ),
    ).toBe(primary);
  },
);

test("with Calm filed, a Bold concept to compare continues no draft", async () => {
  await expect(previousDraft([], 0, "#bbbbbb", "Bold")).rejects.toThrow(
    "design_draft_not_found",
  );
});

test("the hub files a design at the byte limit,rejects one byte more, and keeps the text-document cap", async () => {
  const continued = await previousDraft([{ left: "é".repeat(160_000) }], -2);
  expect(Buffer.byteLength(continued.files["DESIGN.md"]!)).toBeGreaterThan(
    256 * 1024,
  );
  // Two files of half the limit each, so their markup tips the draft over it.
  await expect(
    previousDraft([{ left: "é".repeat(MAX_DESIGN_BYTES / 4) }], -2),
  ).rejects.toThrow("design_draft_too_large");
  const { path } = await hub.seedProject("Design size");
  const files = {
    "DESIGN.md": "# Design",
    "designs/index.html": "<main>Design</main>",
    "designs/data.txt": "",
  };
  const remaining =
    MAX_DESIGN_BYTES - Buffer.byteLength(JSON.stringify({ files }));
  files["designs/data.txt"] =
    "é".repeat(Math.floor(remaining / 2)) + "x".repeat(remaining % 2);
  const content = JSON.stringify({ files });
  const written = await hub.call("POST", `${path}/artifacts`, {
    kind: "design",
    title: "Large",
    content,
  });
  expect(written.ok).toBe(true);
  files["designs/data.txt"] += "x";
  const refused = hub.call("POST", `${path}/artifacts`, {
    kind: "design",
    title: "Too large",
    content: JSON.stringify({ files }),
  });
  await expect(refused).rejects.toThrow("design_too_large");
  await expect(refused).rejects.toThrow(
    `designs/data.txt (${remaining + 1} bytes)`,
  );
  await expect(
    hub.call("POST", `${path}/artifacts`, {
      kind: "problem_brief",
      title: "Too long",
      content: "x".repeat(256 * 1024 + 1),
    }),
  ).rejects.toThrow("invalid_artifact_write");
});

test("the hub files a design again only when its content changed", async () => {
  const { path } = await hub.seedProject("Design versions");
  const file = async (heading: string) =>
    (
      await hub.json<{ artifact: { version: number } }>(
        hub.call("POST", `${path}/artifacts`, {
          kind: "design",
          title: "Design",
          content: JSON.stringify({
            files: {
              "DESIGN.md": heading,
              "designs/index.html": "<main>Design</main>",
            },
          }),
        }),
      )
    ).artifact.version;
  const first = await file("# One");
  expect(await file("# One")).toBe(first);
  expect(await file("# Two")).toBe(first + 1);
});
