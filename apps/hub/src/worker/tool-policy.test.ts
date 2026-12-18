import { describe, expect, test } from "bun:test";
import type { RunRef } from "@corbits-builder/agent-runtime";
import { defineTool, type ToolContext } from "@corbits-builder/plugin/tools";
import { GateRequest } from "@corbits-builder/schemas/gate";
import { type } from "arktype";
import { toolPolicy, type PolicyDirector } from "./tool-policy.ts";

const run: RunRef = {
  runId: "r-coder",
  directorRef: "specialist/app/coder",
  labels: { workspace: "t-1", project: "p-1" },
};

const plain = defineTool({
  name: "read_notes",
  description: "Reads the notes.",
  input: type({ "+": "reject" }),
  run: () => "notes",
});
const asking = defineTool({
  name: "install_package",
  description: "Installs a package.",
  input: type({ name: "string" }),
  approval: "ask",
  run: () => "installed",
});
const screen: GateRequest = {
  kind: "screen",
  resume: "rerun",
  plugin: "cloudflare",
  action: "connect",
  input: {},
};
const guarded = defineTool({
  name: "execute",
  description: "Starts an action.",
  input: type({ action: "string" }),
  guard: (input) => (input.action === "deploy" ? { ask: screen } : "allow"),
  run: () => "started",
});

function policyWith(standing: boolean) {
  const asked: [string, string, string][] = [];
  const director: PolicyDirector = {
    ref: run.directorRef,
    tools: [plain, asking, guarded],
    contextOf: (use) => ({ role: "coder", call: use.call }) as ToolContext,
  };
  const policy = toolPolicy({
    directors: [director],
    approvals: {
      standing: async (runId, projectId, tool) => {
        asked.push([runId, projectId, tool]);
        return standing;
      },
    },
  });
  const decide = (name: string, args: Record<string, unknown>) =>
    policy.decide(
      { run, call: { id: "call-1", name, arguments: args } },
      AbortSignal.timeout(1_000),
    );
  return { decide, asked };
}

describe("tool policy", () => {
  test("a tool that declares neither approval nor guard is allowed without asking for a grant", async () => {
    const { decide, asked } = policyWith(false);
    expect(await decide("read_notes", {})).toEqual({ decision: "allow" });
    expect(await decide("exa__web_search_exa", { query: "x" })).toEqual({
      decision: "allow",
    });
    expect(asked).toEqual([]);
  });

  test("an approval tool with no standing grant asks with a tool-approval request", async () => {
    const { decide, asked } = policyWith(false);
    const verdict = await decide("install_package", { name: "left-pad" });
    expect(verdict.decision).toBe("ask");
    if (verdict.decision !== "ask") return;
    expect(GateRequest.allows(verdict.request)).toBe(true);
    expect(verdict.request).toMatchObject({
      kind: "tool-approval",
      toolDefinition: {
        name: "install_package",
        description: "Installs a package.",
        inputSchema: {
          type: "object",
          properties: { name: { type: "string" } },
        },
      },
      toolArguments: { name: "left-pad" },
    });
    expect(asked).toEqual([["r-coder", "p-1", "install_package"]]);
  });

  test("a standing grant allows an approval tool", async () => {
    const { decide } = policyWith(true);
    expect(await decide("install_package", { name: "left-pad" })).toEqual({
      decision: "allow",
    });
  });

  test("a guard's screen is the ask", async () => {
    const { decide } = policyWith(false);
    expect(await decide("execute", { action: "deploy" })).toEqual({
      decision: "ask",
      request: screen,
    });
    expect(await decide("execute", { action: "build" })).toEqual({
      decision: "allow",
    });
  });

  test("arguments the tool does not take are left to the handler to refuse", async () => {
    const { decide, asked } = policyWith(false);
    expect(await decide("install_package", { name: 3 })).toEqual({
      decision: "allow",
    });
    expect(asked).toEqual([]);
  });
});
