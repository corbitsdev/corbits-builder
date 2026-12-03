import { createPosixTools } from "@intx/tools-posix";
import { type } from "arktype";

// Native tool calls, one JSON line each on stdin, each answered as one JSON line on stdout in the
// order they finish. No agent loop, provider access or inherited operator environment: the parent
// owns OS isolation, limits and cancellation, and ends a call by killing this process.
const Call = type({
  "+": "reject",
  id: "string > 0",
  name: "'read_file' | 'write_file' | 'edit_file' | 'run_shell' | 'search_files' | 'grep'",
  arguments: { "[string]": "unknown" },
});

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function runWorker() {
  const cwd = process.argv[2];
  if (!cwd) throw new Error("missing_workspace");
  const tools = createPosixTools({ cwd });
  const signal = new AbortController().signal;
  const pending = new Map<string, Promise<void>>();

  async function answer(call: typeof Call.infer) {
    try {
      const result = await tools.run(call, signal);
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } catch (error) {
      // The parent surfaces this stderr in its sandbox_tool_process_failed error.
      console.error(formatError(error));
      process.exit(1);
    } finally {
      pending.delete(call.id);
    }
  }

  try {
    for await (const line of console) {
      if (!line.trim()) continue;
      const call = Call.assert(JSON.parse(line));
      pending.set(call.id, answer(call));
    }
    await Promise.all(pending.values());
  } finally {
    await tools.dispose();
  }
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
