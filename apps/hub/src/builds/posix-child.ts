import { workspaceTools } from "@corbits-builder/workspace-tools";
import { type } from "arktype";

// Workspace tool calls, one JSON line each on stdin, each answered as one JSON line on stdout in
// the order they finish. No agent loop, provider access or inherited operator environment: the
// parent owns OS isolation, limits and cancellation, and ends a call by stopping this process.
const Call = type({
  "+": "reject",
  id: "string > 0",
  name: "'read_file' | 'write_file' | 'edit_file' | 'run_shell' | 'search_files' | 'grep'",
  arguments: { "[string]": "unknown" },
});

// What the parent passes as the second argument: the shell's own timeout and where a trimmed
// shell output is kept whole, which must be a folder the sandbox may write.
const Options = type({
  "+": "reject",
  timeoutMs: "number.integer > 0",
  spill: { directory: "string > 0", maxResultChars: "number.integer > 0" },
});

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function runWorker() {
  const workdir = process.argv[2];
  if (!workdir) throw new Error("missing_workspace");
  const options = Options.assert(JSON.parse(process.argv[3] ?? "{}"));
  const tools = workspaceTools({
    workdir,
    // The shell inherits this process's environment, which the sandbox composed.
    shell: "/bin/sh",
    timeoutMs: options.timeoutMs,
    spill: options.spill,
  });
  // A shell command runs in a process group of its own, which a kill of this process's group does
  // not reach; the parent's SIGTERM ends them here before its SIGKILL ends this process.
  const stopping = new AbortController();
  const signal = stopping.signal;
  process.on("SIGTERM", () => {
    stopping.abort();
    process.exit(143);
  });
  const pending = new Map<string, Promise<void>>();

  async function answer(call: typeof Call.infer) {
    try {
      const result = await tools.run(call.name, call.arguments, signal);
      process.stdout.write(
        `${JSON.stringify({ callId: call.id, ...result })}\n`,
      );
    } catch (error) {
      // The parent surfaces this stderr in its sandbox_tool_process_failed error.
      console.error(formatError(error));
      process.exit(1);
    } finally {
      pending.delete(call.id);
    }
  }

  for await (const line of console) {
    if (!line.trim()) continue;
    const call = Call.assert(JSON.parse(line));
    pending.set(call.id, answer(call));
  }
  await Promise.all(pending.values());
}

if (import.meta.main) {
  try {
    await runWorker();
  } catch (error) {
    // The parent surfaces this stderr in its sandbox_tool_process_failed error.
    console.error(formatError(error));
    process.exit(1);
  }
}
