import { afterEach, expect, spyOn, test } from "bun:test";
import type { DB } from "@intx/db";
import type { ModelChoice } from "@corbits-builder/schemas/models";
import { MODEL_PROVIDERS, type ModelDirectory } from "../config/models.ts";
import * as customProviders from "../settings/custom-providers.ts";
import * as policy from "../settings/policy.ts";
import { runPackageVersion, runTelemetry } from "./run-telemetry.ts";

const spies: { mockRestore(): void }[] = [];

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

function fakeRunDb(row: {
  projectId: string | null;
  tenantId: string;
  role: string | null;
  bundle: unknown;
}): DB["db"] {
  const select = () => ({
    from: () => ({
      leftJoin: () => ({
        leftJoin: () => ({
          where: async () => [row],
        }),
      }),
    }),
  });
  return { select } as unknown as DB["db"];
}

test("uses the deployed package version retained in the run, including its content hash", () => {
  expect(
    runPackageVersion({
      closure: {
        topLevel: [
          { name: "coordinator-native", version: "0.34.0-sha-12345678" },
        ],
      },
    }),
  ).toBe("0.34.0-sha-12345678");
});

test("returns nothing for a bundle of the wrong shape", () => {
  expect(runPackageVersion({})).toBeUndefined();
});

test("runTelemetry records sent effort for supported models and omits stripped custom-model effort", async () => {
  const directory: ModelDirectory = [
    ...MODEL_PROVIDERS,
    {
      id: "ollama",
      plugin: "openai-compatible",
      kind: "custom",
      connection: "conn_1",
      keyless: true,
      label: "Ollama",
      hint: "OpenAI Chat Completions",
      baseURL: "http://127.0.0.1:11434/v1",
      models: [
        {
          id: "qwen3",
          contextWindow: 32768,
          maxOutputTokens: 4096,
        },
      ],
    },
  ];
  let modelsChoice: ModelChoice = { profile: "anthropic_default" };
  spies.push(
    spyOn(customProviders, "modelDirectory").mockImplementation(
      async () => directory,
    ),
    spyOn(policy, "loadSettings").mockImplementation(async () => ({
      ...policy.defaultSettings(),
      models: { value: modelsChoice, version: 1 },
    })),
  );
  const db = fakeRunDb({
    projectId: "proj_1",
    tenantId: "tenant_1",
    role: "coordinator",
    bundle: {},
  });

  const shipped = await runTelemetry(db, "run_1");
  expect(shipped.profile).toBe("anthropic_default");
  expect(shipped.effort).toBe("medium");

  const customBinding = {
    provider: "ollama",
    model: "qwen3",
    effort: "medium" as const,
  };
  modelsChoice = {
    profile: "custom_local",
    custom: [
      {
        id: "custom_local",
        label: "Local",
        tiers: {
          low: customBinding,
          medium: customBinding,
          high: customBinding,
          max: customBinding,
        },
      },
    ],
  };
  const custom = await runTelemetry(db, "run_2");
  expect(custom.profile).toBe("custom_local");
  expect(custom.effort).toBeUndefined();
});
