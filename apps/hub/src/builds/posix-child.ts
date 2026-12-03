import { createPosixTools } from "@intx/tools-posix";
import { type } from "arktype";

// A single native tool invocation, with no agent loop, provider access or
// inherited operator environment. The parent owns OS isolation and limits.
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

if (import.meta.main) {
  try {
    const call = Call.assert(JSON.parse(await Bun.stdin.text()));
    const cwd = process.argv[2];
    if (!cwd) throw new Error("missing_workspace");
    const tools = createPosixTools({ cwd });
    try {
      console.log(
        JSON.stringify(await tools.run(call, new AbortController().signal)),
      );
    } finally {
      await tools.dispose();
    }
  } catch (error) {
    // The parent surfaces this stderr in its sandbox_tool_process_failed error.
    console.error(formatError(error));
    console.log(JSON.stringify({ error: "native_tool_execution_failed" }));
    process.exitCode = 1;
  }
}
