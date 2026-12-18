// The lines a workspace's sandbox host (sandbox-host.ts) and the worker (sandbox-client.ts) send
// each other.
import { type } from "arktype";
import { AppRun, SandboxToolchains } from "@corbits-builder/schemas/sandbox";

const Strings = { "[string]": "string" } as const;

export const SandboxHostConfig = type({
  "+": "reject",
  workspace: "string > 0",
  limits: {
    commandTimeoutMs: "number.integer > 0",
    maxToolResultBytes: "number.integer > 0",
  },
  options: {
    "openNetwork?": "boolean",
    "allowedDomains?": "string[]",
    "commands?": Strings,
    "commandModules?": Strings,
    "readOnly?": "string[]",
    "pageWatcher?": "string",
    "browser?": "boolean",
    "app?": "boolean",
    "browsers?": "string",
    "toolchains?": SandboxToolchains,
  },
});
export type SandboxHostConfig = typeof SandboxHostConfig.infer;

const Running = type({ run: AppRun, page: "boolean" });

export const SandboxRequest = type({
  id: "number",
  method: "'run'",
  call: {
    id: "string > 0",
    name: "string > 0",
    arguments: { "[string]": "unknown" },
  },
})
  .or({
    id: "number",
    method: "'command'",
    name: "string > 0",
    args: "string[]",
  })
  .or({ id: "number", method: "'app'", "next?": Running.or("null") })
  .or({
    id: "number",
    method: "'appState' | 'reports' | 'browser' | 'restartApp'",
  });
export type SandboxRequest = typeof SandboxRequest.infer;

export const SandboxOpened = type({ opened: "true" }).or({
  opened: "false",
  error: "string",
});

export const SandboxAnswer = type({
  id: "number",
  ok: "true",
  value: "unknown",
}).or({ id: "number", ok: "false", error: "string" });
