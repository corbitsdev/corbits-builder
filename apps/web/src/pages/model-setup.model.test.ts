import { expect, test } from "bun:test";
import type { ModelCatalog } from "@corbits-builder/schemas/models";
import {
  apiKeyAndCustomTiles,
  CUSTOM_ENDPOINT_TILE_ID,
} from "./model-catalog.ts";
import { needsModelSetup } from "./model-setup.model.ts";

test("counts connected keyless custom providers as connected in needsModelSetup", () => {
  expect(
    needsModelSetup([
      {
        connections: [{ credentialSet: false, status: "connected" }],
      },
    ]),
  ).toBe(false);
  expect(
    needsModelSetup([
      {
        connections: [{ credentialSet: false, keyless: true }],
      },
    ]),
  ).toBe(false);
  expect(
    needsModelSetup([
      {
        connections: [
          { credentialSet: false, keyless: true, status: "unavailable" },
        ],
      },
    ]),
  ).toBe(true);
  expect(
    needsModelSetup([
      {
        connections: [{ credentialSet: true, status: "refused" }],
      },
    ]),
  ).toBe(false);
  expect(
    needsModelSetup([
      {
        connections: [{ credentialSet: true, status: "unconfigured" }],
      },
    ]),
  ).toBe(false);
});

test("includes custom endpoint tile in onboarding api key tiles when custom APIs exist", () => {
  const catalog: Pick<ModelCatalog, "providers" | "customApis"> = {
    providers: [
      {
        id: "anthropic",
        plugin: "anthropic",
        kind: "api_key",
        label: "Anthropic",
        hint: "Anthropic",
        baseURL: "https://api.anthropic.com",
        models: [{ id: "sonnet", label: "Sonnet" }],
        connections: [],
      },
    ],
    customApis: [{ id: "openai-compatible", label: "OpenAI Chat Completions" }],
  };
  expect(apiKeyAndCustomTiles(catalog).map((tile) => tile.id)).toEqual([
    "anthropic",
    CUSTOM_ENDPOINT_TILE_ID,
  ]);
  expect(
    apiKeyAndCustomTiles({ ...catalog, customApis: [] }).map((tile) => tile.id),
  ).toEqual(["anthropic"]);
});
