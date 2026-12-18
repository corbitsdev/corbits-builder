// What the model is offered in a workspace: the six file and shell tools the sandbox child runs,
// under the schemas the child checks them against, and the tools Builder adds beside them.
import { type } from "arktype";
import { PortVariable, type AppRun } from "@corbits-builder/schemas/sandbox";
import { shellCommands } from "../config/tools.ts";
import { SANDBOX_SHELL } from "./posix-sandbox.ts";

// Descriptions read after "must be", in the error a model gets for an argument that does not fit,
// as the sandbox child's own checks write theirs.
const where = type.string.describe("a path relative to the working directory");
const count = (what: string) =>
  type("number >= 0").describe(`${what} of 0 or more`);
const limit = (what: string) =>
  type("number.integer > 0").describe(`a maximum number of ${what}`);

export const ReadFileInput = type({
  path: where,
  "offset?": type("number >= 0").describe("a first line, counted from 0"),
  "limit?": count("a number of lines"),
});
// The text a write carries is optional here so a call whose long text did not arrive is told how
// to send it in parts, rather than only that it is missing.
export const WriteFileInput = type({
  path: where,
  "content?": type.string.describe("the full new content"),
});
export const EditFileInput = type({
  path: where,
  old_string: type.string.describe("the exact text to find"),
  "new_string?": type.string.describe("the replacement text"),
  "replace_all?": type.boolean.describe(
    "whether to replace every occurrence instead of requiring one",
  ),
});
export const RunShellInput = type({
  command: type.string.describe("a command line"),
  "timeout_ms?": count(
    "a timeout in milliseconds, capped at the configured limit,",
  ),
});
export const SearchFilesInput = type({
  pattern: type.string.describe("a glob such as **/*.ts or src/*.{css,html}"),
  "path?": where,
  "limit?": limit("paths"),
});
export const GrepInput = type({
  pattern: type.string.describe("a JavaScript regular expression"),
  "path?": where,
  "glob?": type.string.describe("a glob the searched file paths must match"),
  "context?": type("number.integer >= 0").describe(
    "a number of lines around each match",
  ),
  "limit?": limit("matching lines"),
});

/** The six tools the sandbox child runs, by the name the model calls them. */
export const WORKSPACE_TOOLS = {
  read_file: {
    description:
      "Read a text file in the working directory and return it with 1-based line numbers.",
    input: ReadFileInput,
  },
  write_file: {
    description:
      "Write a whole file in the working directory, creating parent directories as needed.",
    input: WriteFileInput,
  },
  edit_file: {
    description:
      "Replace an exact string in a file. old_string must occur exactly once unless replace_all is true.",
    input: EditFileInput,
  },
  run_shell: {
    description:
      "Run a shell command in the working directory. Returns combined stdout and stderr, prefixed with the exit code when it is not zero.",
    input: RunShellInput,
  },
  search_files: {
    description:
      "Find files in the working directory whose path matches a glob (** spans directories, {a,b} is either; a glob without / matches the file name). .git and node_modules are skipped.",
    input: SearchFilesInput,
  },
  grep: {
    description:
      "Search file contents in the working directory by regular expression. Prints path:line:text for each matching line; .git and node_modules are skipped.",
    input: GrepInput,
  },
} as const;
export type WorkspaceToolName = keyof typeof WORKSPACE_TOOLS;

// run_shell, told what the sandbox gives a command. A coder took check-stack, a command Builder
// puts on PATH, for a missing tool and ran what it runs by hand, which no finish check counts.
export const shellDescription = (commands: readonly string[]) =>
  `${WORKSPACE_TOOLS.run_shell.description} ${SANDBOX_SHELL}${shellCommands(commands)}`;

export const APP_STATUS_TOOL = "app_status";
export const AppStatusInput = type({
  "+": "reject",
  "command?": "string > 0",
  "waitFor?": "string > 0",
  "port?": PortVariable,
});
export const APP_STATUS_DESCRIPTION =
  "Starts and reports on the program that keeps running while you work, such as the project's dev server, a server, a bot or a desktop app: its command, url (its address, to open in the browser), ports (the port each environment variable was given), whether it is running, whether it is ready, and the last lines of its log. Nothing runs until you first call it. With no command it starts the project's own program (its stack.run), or reports on what runs, starting it again only if it or one of its parts failed. A command starts that program instead, stopping whatever ran. Every program gets a free port in each port variable the project's stack.run declares (in the web starter CLIENT_PORT for the page and PORT for the API), or in PORT alone when it declares none, and its url is served from stack.run's port variable; name another variable in port to serve the url from it instead, and it is given a port too. A variable keeps its port across restarts. When waitFor is given the call waits until that text appears in its output. The program keeps running across your later calls, reloads code changes itself when its command watches files, and stops when your run ends. There is no display: a program that needs a window starts and its output can be read, but nothing is drawn, so prove its logic with tests and say in your reply what could not be seen.";

/**
 * The program a command given to app_status runs: given a port in each variable the project's own
 * program is, or PORT alone, and answering on the variable the call names, else the project's.
 */
export function startedRun(
  command: string,
  input: { waitFor?: string; port?: string },
  declared: AppRun | undefined,
): AppRun {
  const variables = declared
    ? [declared.port, ...declared.extraPorts]
    : ["PORT"];
  const port = input.port ?? variables[0]!;
  const run: AppRun = {
    command,
    port,
    extraPorts: variables.filter((name) => name !== port),
  };
  if (input.waitFor !== undefined) run.waitFor = input.waitFor;
  return run;
}
