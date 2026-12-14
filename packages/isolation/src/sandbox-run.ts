import {
  SandboxManager,
  SandboxRuntimeConfigSchema,
} from "@anthropic-ai/sandbox-runtime";

const [settingsPath, command] = process.argv.slice(2);
if (!settingsPath || command === undefined)
  throw new Error("usage: sandbox-run <settings.json> <command>");

const settings: unknown = JSON.parse(await Bun.file(settingsPath).text());
if (typeof settings !== "object" || settings === null)
  throw new Error(`${settingsPath} does not hold a settings object`);
const config = SandboxRuntimeConfigSchema.parse(settings);

// Every host is allowed: the sandbox contains the files a command reaches, not the network.
await SandboxManager.initialize(config, () => Promise.resolve(true));
const wrapped = await SandboxManager.wrapWithSandbox(command, "/bin/sh");
const child = Bun.spawn(["/bin/sh", "-c", wrapped], {
  stdin: "ignore",
  stdout: "inherit",
  stderr: "inherit",
});
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => child.kill(signal));
const code = await child.exited;
await SandboxManager.reset();
process.exit(code);
