import { afterAll, beforeAll, expect, test } from "bun:test";
import type { ProjectExport } from "@corbits-builder/schemas/project";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
});

afterAll(() => hub?.close());

// The coordinator an import starts needs a model to start on; no turn of it is ever taken.
async function withModel(workspace: string) {
  const provider = await hub.client.createCustomProvider(workspace, {
    name: "Unused",
    models: [
      {
        id: "unused",
        label: "Unused",
        contextWindow: 100_000,
        maxOutputTokens: 8_000,
      },
    ],
    connection: {
      api: "openai-compatible",
      baseURL: "http://127.0.0.1:9/v1",
      secret: "sk-unused",
    },
  });
  const binding = {
    provider: provider.id,
    model: "unused",
    effort: "high" as const,
  };
  await hub.client.savePersonalSettings(workspace, {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: {
      models: {
        baseVersion: 0,
        value: {
          profile: "unused",
          custom: [
            {
              id: "unused",
              label: "Unused",
              tiers: {
                low: binding,
                medium: binding,
                high: binding,
                max: binding,
              },
            },
          ],
        },
      },
    },
  });
}

test("importing a project records the person's approval of exactly the documents its file marks approved", async () => {
  const { id: workspace } = await hub.client.createWorkspace({
    name: "Imports",
  });
  await withModel(workspace);
  const file: ProjectExport = {
    format: "corbits-builder.project",
    version: 1,
    title: "Imported tracker",
    documents: [
      {
        kind: "product_requirements",
        title: "Requirements",
        content: "# Requirements\n\nA release tracker.",
        approved: true,
      },
      {
        kind: "constraints",
        title: "Constraints",
        content: "# Constraints\n\nRuns in the browser.",
        approved: false,
      },
    ],
  };
  const { projectId } = await hub.json<{ projectId: string }>(
    hub.call("POST", `/api/tenants/${workspace}/projects/import`, file),
  );
  const { tenantId } = await hub.client.project(workspace, projectId);
  const { artifacts } = await hub.json<{
    artifacts: {
      kind: string;
      version: number;
      approvedVersion?: number;
      approvedAt?: string;
    }[];
  }>(
    hub.call("GET", `/api/tenants/${tenantId}/projects/${projectId}/artifacts`),
  );
  const byKind = new Map(artifacts.map((each) => [each.kind, each]));

  expect(byKind.get("product_requirements")).toMatchObject({
    version: 1,
    approvedVersion: 1,
    approvedAt: expect.any(String),
  });
  expect(byKind.get("constraints")).toMatchObject({ version: 1 });
  expect(byKind.get("constraints")?.approvedVersion).toBeUndefined();
});
