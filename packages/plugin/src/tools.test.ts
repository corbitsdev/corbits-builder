import { expect, test } from "bun:test";
import { BuilderUnavailable } from "./run-hub.ts";
import {
  fixedTools,
  SshCredentialError,
  sshCredentialFailure,
  type Outcome,
  type ToolContext,
} from "./tools.ts";

// A plugin's fixed tools, each answering with what its deps make of the call.
const tools = fixedTools<{ answer: () => Promise<Outcome> }>({
  credentials: ["example"],
  tools: {
    example_run: {
      description: "Runs.",
      run: (deps) => deps.answer(),
    },
  },
  deps: () => ({ answer: current }),
});
let current: () => Promise<Outcome>;

const context = {
  role: "example",
  call: { id: "call", name: "example_run" },
  signal: new AbortController().signal,
} as ToolContext;

async function call(answer: () => Promise<Outcome>) {
  current = answer;
  const [tool] = tools;
  if (tool === undefined) throw new Error("no tools");
  return tool.run({}, context);
}

test("the tools declare the plugin's keys and nothing else", () => {
  const [tool] = tools;
  expect(tool?.credentials).toEqual(["example"]);
});

test("an outcome is answered as JSON, marked as an error when it is not ok", async () => {
  expect(await call(async () => ({ ok: true, url: "http://x/" }))).toBe(
    '{"ok":true,"url":"http://x/"}',
  );
  expect(
    await call(async () => ({ ok: false, code: "busy", tries: 2 })),
  ).toEqual({ content: '{"ok":false,"code":"busy","tries":2}', isError: true });
});

test("whatever a tool throws is builder_unavailable and nothing else, never a status, message or path", async () => {
  for (const thrown of [
    new BuilderUnavailable({
      cause: new Error("HTTP 401 /api/tenants/t/projects/p/run-values"),
    }),
    new TypeError("fetch failed: ECONNREFUSED 127.0.0.1:8000"),
    new Error("server printed: root:x:0:0"),
  ])
    expect(
      await call(async () => {
        throw thrown;
      }),
    ).toEqual({
      content: '{"ok":false,"code":"builder_unavailable"}',
      isError: true,
    });
});

test("an ssh credential failure is read off the credential's own error and no other", () => {
  expect(sshCredentialFailure(new SshCredentialError("unreachable"))).toBe(
    "unreachable",
  );
  expect(sshCredentialFailure(new Error("unreachable"))).toBe(undefined);
  expect(
    sshCredentialFailure(
      Object.assign(new Error("x"), {
        name: "SshCredentialError",
        failure: "unreachable",
      }),
    ),
  ).toBe(undefined);
});
