import { expect, test } from "bun:test";
import { withoutResumeContext } from "../config/resume.ts";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { CATALOG } from "./catalog.ts";
import { createExecuteTools, withPluginHint } from "./tools.ts";

test("a field-matched hint names the font picker alone after the person's words and strips back to them", () => {
  const hinted = withPluginHint("fields", "the font is ugly");
  expect(hinted).toStartWith("the font is ugly\n\nBuilder's note");
  expect(hinted).toContain(
    'execute({ plugin: "designer", action: "pick-fonts" })',
  );
  expect(hinted).not.toContain("pick-colours");
  expect(withoutResumeContext(hinted)).toBe("the font is ugly");
});

// "small" is a size, not a typeface, but trigger words match it anyway: the false positive to measure.
test("a trigger hint follows a whole trigger word only", () => {
  expect(withPluginHint("triggers", "the font is too small")).toContain(
    "- designer pick-fonts:",
  );
  expect(withPluginHint("triggers", "I want to confront this problem")).toBe(
    "I want to confront this problem",
  );
});

test("an unrelated message, or the hint switched off, is delivered unchanged", () => {
  for (const hint of ["triggers", "fields"] as const)
    expect(withPluginHint(hint, "add a login page")).toBe("add a login page");
  expect(withPluginHint("off", "the font is ugly")).toBe("the font is ugly");
});

const deployment = {
  source: {
    kind: "asset" as const,
    assetId: "asset",
    package: { format: "tarball" as const },
  },
  entry: "entry",
  pin: "@corbits-builder/coder@1.0.0",
  sourceOfferingIds: ["offering"],
  defaultSourceOfferingId: "offering",
};
const workflows = {
  "writer-product-requirements": deployment,
  "writer-build-plan": deployment,
  "writer-document": deployment,
  reviewer: deployment,
  coder: deployment,
  designer: deployment,
};

// The coordinator's check of an execute call before it runs, reading project values from a hub that
// answers with response.
function executeCheck(response: () => Response) {
  const fetch = async () => response();
  const capabilities = {
    resolve: () => ({ resolve: async () => ({ kind: "http", fetch }) }),
  } as unknown as RuntimeCapabilities;
  const { checkCall } = createExecuteTools({
    tenantId: "tenant",
    projectId: "project",
    domain: "example.invalid",
    workflows,
    maxResultBytes: 16384,
  })({ capabilities } as never);
  if (!checkCall) throw new Error("the execute tools check no calls");
  return {
    check: (action: string, input: Record<string, unknown>) =>
      checkCall({
        id: "call",
        name: "execute",
        arguments: { plugin: "designer", action, input },
      }),
  };
}

test("an execute call of designer pick-fonts does not pause when the project's fonts cannot be read", async () => {
  const { check } = executeCheck(() =>
    Response.json({ code: "forbidden" }, { status: 403 }),
  );
  await expect(check("pick-fonts", {})).rejects.toThrow(
    "forbidden: the hub refused the call (HTTP 403)",
  );
});

test("discover fetches all project context in 1 batched HTTP call", async () => {
  const requests: string[] = [];
  const fetch = async (input: Request | URL | string) => {
    let raw = String(input);
    if (input instanceof Request) raw = input.url;
    const parsed = new URL(raw, "http://hub.local");
    const { pathname: path, search } = parsed;
    requests.push(path + search);
    if (path.endsWith("/discover-context")) {
      const includeValues =
        parsed.searchParams.get("includeValues") !== "false";
      let values: Record<string, null> = { "plugins.build-web-app": null };
      if (includeValues) {
        values = Object.fromEntries(
          [...CATALOG.values.keys()].map((key) => [key, null]),
        );
      }
      return Response.json({
        artifacts: {
          artifacts: [],
          inFlight: [],
          failed: [],
          awaitingApproval: [],
          appBuilt: false,
          preferences: {},
          preferenceGuidance: [],
        },
        checks: [],
        following: [],
        plan: {
          steps: [],
          updatedAt: null,
          screens: [],
          asked: [],
        },
        values,
      });
    }
    return Response.json({ code: "unexpected_route", path }, { status: 404 });
  };
  const capabilities = {
    resolve: () => ({ resolve: async () => ({ kind: "http", fetch }) }),
  } as unknown as RuntimeCapabilities;
  const { run } = createExecuteTools({
    tenantId: "tenant",
    projectId: "project",
    domain: "example.invalid",
    workflows,
    maxResultBytes: 16384,
  })({ capabilities } as never);
  const result = await run(
    {
      id: "call-1",
      name: "discover",
      arguments: { query: "build a web app" },
    },
    new AbortController().signal,
  );
  expect(result.isError).toBeUndefined();
  expect(requests).toEqual([
    "/api/tenants/tenant/projects/project/discover-context",
  ]);

  const byPlugin = await run(
    {
      id: "call-2",
      name: "discover",
      arguments: { plugin: "designer" },
    },
    new AbortController().signal,
  );
  expect(byPlugin.isError).toBeUndefined();
  expect(requests).toEqual([
    "/api/tenants/tenant/projects/project/discover-context",
    "/api/tenants/tenant/projects/project/discover-context?includeValues=false",
  ]);
});

test("discover accepts a batched payload larger than a single-slice maxResultBytes cap", async () => {
  const largeValue = "x".repeat(2048);
  const fetch = async () =>
    Response.json({
      artifacts: {
        artifacts: [],
        inFlight: [],
        failed: [],
        awaitingApproval: [],
        appBuilt: false,
        preferences: {},
        preferenceGuidance: [],
      },
      checks: [],
      following: [],
      plan: {
        steps: [],
        updatedAt: null,
        screens: [],
        asked: [],
      },
      values: {
        ...Object.fromEntries(
          [...CATALOG.values.keys()].map((key) => [key, null]),
        ),
        "brand.guidelines": largeValue,
      },
    });
  const capabilities = {
    resolve: () => ({ resolve: async () => ({ kind: "http", fetch }) }),
  } as unknown as RuntimeCapabilities;
  const { run } = createExecuteTools({
    tenantId: "tenant",
    projectId: "project",
    domain: "example.invalid",
    workflows,
    maxResultBytes: 1024,
  })({ capabilities } as never);
  const result = await run(
    {
      id: "call-large",
      name: "discover",
      arguments: { query: "build a web app" },
    },
    new AbortController().signal,
  );
  expect(result.isError).toBeUndefined();
});

test("the question tool the coordinator is offered describes each of its fields in Builder's words", () => {
  const { definitions } = createExecuteTools()({} as never);
  const question = definitions.find(({ name }) => name === "question");
  const described = { description: expect.stringMatching(/\S/) };
  expect(question?.inputSchema).toMatchObject({
    properties: {
      questions: {
        description: expect.stringMatching(/\S/),
        items: {
          properties: {
            question: described,
            header: described,
            multiple: described,
            custom: described,
            options: {
              description: expect.stringMatching(/\S/),
              items: {
                properties: { label: described, description: described },
              },
            },
          },
        },
      },
    },
  });
});
