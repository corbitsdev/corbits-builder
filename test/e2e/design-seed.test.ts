import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { grant } from "@intx/db/schema";
import type { DesignDraft } from "@corbits-builder/schemas/artifact";
import { customProperties } from "@corbits-builder/schemas/stylesheet";
import { startInProcessHub } from "./support/in-process-hub.ts";

const DESIGNER = resolve(import.meta.dir, "../../plugins/designer");
const STARTER = "starter/.builder";

type TokenFile = {
  color: { light: { primary: { $value: { hex: string } } } };
};

const tokenFile = (id: string): Promise<TokenFile> =>
  Bun.file(`${DESIGNER}/tokens/${id}.tokens.json`).json();

// With a set of design tokens in use, a run starts from the starter in that set, even when its
// concept shares a full theme's label as the Editorial quick design does. With none, a concept
// named for a full theme starts from that theme as it is.
const CASES: [string, string | undefined, string][] = [
  ["Quiet ledger", "pastel", STARTER],
  ["Editorial", "editorial", STARTER],
  ["Editorial", undefined, "themes/editorial"],
];

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

async function runDesign(label: string, set: string | undefined) {
  const { projectId, person, path } = await hub.seedProject("Design seed");
  if (set !== undefined)
    await hub.call("POST", `${path}/values`, {
      values: {
        "design.tokens": { [set]: await tokenFile(set) },
        "design.theme": set,
      },
    });
  const designer = await hub.seedRun(person, "designer", true);
  await hub.db.execute(
    sql`insert into sb_design_concept (run_id, tenant_id, project_id, label, direction) values (${designer.id}, ${person.tenantId}, ${projectId}, ${label}, 'Warm paper')`,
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
  return hub.json<DesignDraft>(
    hub.call(
      "GET",
      `${path}/design-themes/run`,
      undefined,
      await hub.runHeaders(designer.principalId),
    ),
  );
}

test.each(CASES)(
  "a %s designer run with the set %p in use starts from %s",
  async (label, set, source) => {
    const { files } = await runDesign(label, set);
    expect(files["DESIGN.md"]).toBe(
      await Bun.file(`${DESIGNER}/${source}/DESIGN.md`).text(),
    );
    const styles = files["designs/styles.css"];
    if (styles === undefined) throw new Error("the run has no stylesheet");
    if (set === undefined) {
      expect(styles).toBe(
        await Bun.file(`${DESIGNER}/${source}/designs/styles.css`).text(),
      );
      return;
    }
    const { color } = await tokenFile(set);
    expect(customProperties(styles, ":root")?.get("primary")).toBe(
      color.light.primary.$value.hex,
    );
  },
);
