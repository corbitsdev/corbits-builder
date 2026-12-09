import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { grant } from "@intx/db/schema";
import type { DesignDraft } from "@corbits-builder/schemas/artifact";
import { customProperties } from "@corbits-builder/schemas/stylesheet";
import { startInProcessHub } from "./support/in-process-hub.ts";

const marketStall: { light: { primary: { $value: { hex: string } } } } =
  await Bun.file(
    resolve(
      import.meta.dir,
      "../../plugins/designer/tokens/market-stall.tokens.json",
    ),
  ).json();

// A concept named for a theme starts from that theme's stylesheet; one named for none, from the
// design starter's.
const LABELS = ["Workbench", "Quiet ledger"];

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

test.each(LABELS)(
  "a %s designer run starts with the project's set of design tokens in use in its :root",
  async (label) => {
    const { projectId, person, path } = await hub.seedProject("Design seed");
    await hub.call("POST", `${path}/values`, {
      values: {
        "design.tokens": { "market-stall": marketStall },
        "design.theme": "market-stall",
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
    const theme = await hub.json<DesignDraft>(
      hub.call(
        "GET",
        `${path}/design-themes/run`,
        undefined,
        await hub.runHeaders(designer.principalId),
      ),
    );
    expect(
      customProperties(theme.files["designs/styles.css"]!, ":root")?.get(
        "primary",
      ),
    ).toBe(marketStall.light.primary.$value.hex);
  },
);
