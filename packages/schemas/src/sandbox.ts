import { type } from "arktype";

export const PortVariable = type(/^[A-Z][A-Z0-9_]*$/);
// A program that keeps running while a project is worked on, as a starter's run and a project's
// stack.run declare it: its command, a line it prints once it is ready, the environment variable
// given the free port it answers on, and any others it needs a free port in, such as an API a dev
// server sends requests on to.
export const AppRun = type({
  "+": "reject",
  command: "string > 0",
  "waitFor?": "string > 0",
  port: PortVariable,
  extraPorts: PortVariable.array().default(() => []),
});
export type AppRun = typeof AppRun.infer;

// Toolchain folders the hub's operator lets every build sandbox read but never write.
export const SandboxToolchains = type({
  paths: type("string > 0").array(),
  dataDir: "string > 0",
  // A module whose createReplayExecutor answers the tools in place of the sandbox; only tests set it.
  "replay?": "string > 0",
});
export type SandboxToolchains = typeof SandboxToolchains.infer;
