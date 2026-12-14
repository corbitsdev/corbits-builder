// Holds one workspace's sandbox for the worker. srt's sandbox manager is process-global, so each
// open workspace is a process of its own, as each live app is. The first argument is the sandbox's
// configuration (SandboxHostConfig). Each stdin line is a request, answered on stdout as one line
// carrying its id once it settles; `{ cancel: id }` aborts a request still running. The first line
// written says whether the sandbox opened. Closing stdin or SIGTERM disposes the sandbox and ends
// the process.
import { type } from "arktype";
import { parseJson } from "../lib/json.ts";
import { buildPackageLayout } from "./package-layout.ts";
import {
  createPosixBuildExecutor,
  type BuildExecutor,
} from "./posix-sandbox.ts";
import { SandboxHostConfig, SandboxRequest } from "./sandbox-protocol.ts";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const write = (line: unknown) => {
  process.stdout.write(`${JSON.stringify(line)}\n`);
};

const config = SandboxHostConfig.assert(JSON.parse(process.argv[2] ?? "null"));

let executor: BuildExecutor;
try {
  executor = await createPosixBuildExecutor(
    config.workspace,
    config.limits,
    await buildPackageLayout(),
    config.options,
  );
} catch (error) {
  write({ opened: false, error: message(error) });
  process.exit(1);
}
write({ opened: true });

const running = new Map<number, AbortController>();

async function answer(request: SandboxRequest, signal: AbortSignal) {
  switch (request.method) {
    case "run":
      return executor.run(request.call, signal);
    case "command":
      return executor.command(request.name, request.args, signal);
    case "app":
      return executor.app(request.next ?? undefined);
    case "appState":
      return executor.appState() ?? null;
    case "reports":
      return executor.reports();
    case "browser":
      return executor.browser();
    case "restartApp":
      return (await executor.restartApp()) ?? null;
  }
}

async function serve(request: SandboxRequest) {
  const controller = new AbortController();
  running.set(request.id, controller);
  try {
    write({
      id: request.id,
      ok: true,
      value: await answer(request, controller.signal),
    });
  } catch (error) {
    write({ id: request.id, ok: false, error: message(error) });
  } finally {
    running.delete(request.id);
  }
}

function handle(line: string) {
  const parsed = parseJson(line);
  const cancel = type({ cancel: "number" })(parsed);
  if (!(cancel instanceof type.errors)) {
    running.get(cancel.cancel)?.abort(new Error("tool_call_cancelled"));
    return;
  }
  const request = SandboxRequest(parsed);
  if (request instanceof type.errors) {
    process.stderr.write(`Skipped a request line: ${request.summary}\n`);
    return;
  }
  void serve(request);
}

let closing = false;
async function close(code: number) {
  if (closing) return;
  closing = true;
  for (const controller of running.values())
    controller.abort(new Error("sandbox_closed"));
  try {
    await executor.dispose();
  } catch (error) {
    process.stderr.write(`Disposing the sandbox failed: ${message(error)}\n`);
  }
  process.exit(code);
}
process.once("SIGTERM", () => void close(0));

try {
  for await (const line of console) if (line.trim()) handle(line);
} catch (error) {
  process.stderr.write(`Reading requests failed: ${message(error)}\n`);
  await close(1);
}
await close(0);
