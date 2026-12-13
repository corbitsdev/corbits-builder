import { expect, test } from "bun:test";
import type { InstalledWorkflows } from "@corbits-builder/schemas/installed-workflows";
import { staleRuns } from "./upgrade-agents.ts";

const deployment = (pin: string) => ({
  source: {
    kind: "asset" as const,
    assetId: "asset",
    package: { format: "tarball" as const },
  },
  entry: "dist/workflow.mjs",
  pin,
  sourceOfferingIds: ["offering"],
  defaultSourceOfferingId: "offering",
});
const installed: InstalledWorkflows = {
  schemaVersion: 3,
  packages: {
    coordinator: deployment(
      "@corbits-builder/coordinator-native@1.0.0-sha-new",
    ),
    "writer-product-requirements": deployment(
      "@corbits-builder/writer-product-requirements-native@1.0.0-sha-new",
    ),
    "writer-build-plan": deployment(
      "@corbits-builder/writer-build-plan-native@1.0.0-sha-new",
    ),
    "writer-document": deployment(
      "@corbits-builder/writer-document-native@1.0.0-sha-new",
    ),
    reviewer: deployment("@corbits-builder/reviewer-native@1.0.0-sha-new"),
    coder: deployment("@corbits-builder/coder-native@1.0.0-sha-new"),
    designer: deployment("@corbits-builder/designer-native@1.0.0-sha-new"),
    presenter: deployment("@corbits-builder/presenter-native@1.0.0-sha-new"),
  },
};
const frozen = (name: string, version: string) => ({
  closure: { topLevel: [{ name, version }] },
});

test("a run is stale when its frozen pin is not one installed for its role", () => {
  const runs = [
    {
      runId: "old-coder",
      role: "coder" as const,
      bundle: frozen("@corbits-builder/coder-native", "1.0.0-sha-old"),
    },
    {
      runId: "coder",
      role: "coder" as const,
      bundle: frozen("@corbits-builder/coder-native", "1.0.0-sha-new"),
    },
    {
      runId: "designer",
      role: "designer" as const,
      bundle: frozen("@corbits-builder/designer-native", "1.0.0-sha-new"),
    },
    {
      runId: "old-designer",
      role: "designer" as const,
      bundle: frozen("@corbits-builder/designer-native", "1.0.0-sha-old"),
    },
    {
      runId: "document-writer",
      role: "writer" as const,
      bundle: frozen(
        "@corbits-builder/writer-document-native",
        "1.0.0-sha-new",
      ),
    },
    {
      runId: "single-writer",
      role: "writer" as const,
      bundle: frozen("@corbits-builder/writer-native", "1.0.0-sha-old"),
    },
    { runId: "unreadable", role: "writer" as const, bundle: {} },
  ];
  expect(staleRuns(runs, installed).map((run) => run.runId)).toEqual([
    "old-coder",
    "old-designer",
    "single-writer",
    "unreadable",
  ]);
});

test("createAgentUpgrades hard-cuts over outdated coordinators and keeps going when prunePlan throws", async () => {
  const { createAgentUpgrades } = await import("./upgrade-agents.ts");
  const events: string[] = [];
  const fakeRows = [
    {
      runId: "coord-old",
      active: true,
      principalId: "user-1",
      status: "running",
      address: "addr-coord",
      cancellationRequestedAt: null,
      cancellationReason: null,
      bundle: frozen("@corbits-builder/coordinator-native", "1.0.0-sha-old"),
    },
  ];
  let selectCount = 0;
  const fakeDb = {
    select: () => {
      const idx = selectCount++;
      const chain = {
        from: () => chain,
        innerJoin: () => chain,
        leftJoin: () => chain,
        where: () => {
          const rows = idx === 0 ? fakeRows : [];
          return Object.assign(Promise.resolve(rows), {
            orderBy: () =>
              Object.assign(Promise.resolve(rows), {
                limit: async () => rows,
              }),
          });
        },
      };
      return chain;
    },
  } as unknown as Parameters<typeof createAgentUpgrades>[0]["db"];

  const upgrades = createAgentUpgrades({
    db: fakeDb,
    runs: {
      latestRunEvents: async () => new Map(),
    } as unknown as Parameters<typeof createAgentUpgrades>[0]["runs"],
    installed: async () => installed,
    startup: {
      release: async () => {
        events.push("release");
      },
      ensure: async () => {
        events.push("ensure");
      },
    },
    cancel: async (_tenantId, runId, reason) => {
      events.push(`cancel:${runId}:${reason}`);
    },
    mail: async () => {},
    prunePlan: async () => {
      events.push("prune");
      throw new Error("transient lock timeout");
    },
  });

  await upgrades.open({ tenantId: "t-1", principalId: "user-1" }, "p-1");
  expect(events).toEqual([
    "cancel:coord-old:coordinator_upgraded",
    "release",
    "prune",
    "ensure",
  ]);
});
