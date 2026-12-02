import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { type } from "arktype";
import { hasCode } from "@intx/types/has-code";
import { isRecord } from "../lib/json.ts";
import type { ToolCall, ToolResult, ToolRunner } from "@intx/types/runtime";
import {
  type ApprovedPackages,
  PACKAGE_INSTALL_TOOL,
  PackageInstallInput,
  packageName,
  PLANNED_INSTALL_TOOL,
  plannedInstall,
} from "@corbits-builder/schemas/package-install";

const inputSchema = { ...PackageInstallInput.toJsonSchema() };
const WHERE =
  "into the one package of the project that imports them: . for the project itself, or in a web app's workspace client, server or packages/<name>";
// What the shell refuses (installKind), told before a coder tries it.
const SHELL_REFUSES =
  "The shell refuses bunx, npx and every package install other than a bare bun install, so packages come only through these tools; run an installed package's command with bun run.";
export const packageInstallDefinitions = [
  {
    name: PACKAGE_INSTALL_TOOL,
    description: `Install npm packages with bun add ${WHERE}. Depending on the person's settings, an install may wait for their approval; a package the approved build plan names installs without waiting through ${PLANNED_INSTALL_TOOL}. When an install is declined, build without those packages. ${SHELL_REFUSES}`,
    inputSchema,
  },
  {
    name: PLANNED_INSTALL_TOOL,
    description: `Install npm packages the approved build plan names with bun add ${WHERE}, without waiting for the person. A package the plan names without a version installs as given; one it pins installs at that version, so give it bare or at that version. Any other package, or another version, is not installed; install it with ${PACKAGE_INSTALL_TOOL}.`,
    inputSchema,
  },
];

/**
 * The commands of a shell command line, each as its words, with quotes and backslashes read the
 * way a shell reads them. A command ends at ; & | or a newline, and a subshell or a substitution
 * holds commands of its own, inside double quotes too. Where a redirection goes is no word.
 */
function shellCommands(line: string): string[][] {
  let command: string[] = [];
  const commands = [command];
  // The command, word and quote each open substitution was written in, which go on after it, and
  // whether a backtick opened it.
  const open: {
    command: string[];
    word: string | undefined;
    quote: string | undefined;
    tick: boolean;
  }[] = [];
  let word: string | undefined;
  let quote: string | undefined;
  // What follows the quote that is open.
  let quoted = "";
  let escaped = false;
  // Whether the next word is where a redirection goes.
  let redirects = false;
  let comment = false;
  let previous = "";
  const add = (char: string) => {
    word = (word ?? "") + char;
  };
  const endWord = () => {
    if (word === undefined) return;
    if (!redirects) command.push(word);
    redirects = false;
    word = undefined;
  };
  const endCommand = () => {
    endWord();
    redirects = false;
    command = [];
    commands.push(command);
  };
  for (const char of line) {
    if (comment && char !== "\n") continue;
    comment = false;
    if (quote) quoted += char;
    if (escaped) {
      // A backslash before a newline continues the line.
      if (char !== "\n") add(char);
      escaped = false;
      previous = "";
      continue;
    }
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else add(char);
    } else if (char === "\\") escaped = true;
    else if (
      char === "`"
        ? !open.at(-1)?.tick
        : char === "(" && (!quote || previous === "$")
    ) {
      // The backtick stays in the word it is written in, as the $ of $( does, so that word is
      // known to hold a substitution.
      if (char === "`") add(char);
      open.push({ command, word, quote, tick: char === "`" });
      word = undefined;
      quote = undefined;
      endCommand();
    } else if (!quote && (char === "`" || char === ")")) {
      endCommand();
      const outer = open.pop();
      if (outer) {
        command = outer.command;
        word = outer.word;
        quote = outer.quote;
      }
    } else if (char === quote) quote = undefined;
    else if (quote) add(char);
    else if (char === "'" || char === '"') {
      quote = char;
      quoted = "";
      add("");
    } else if (char === "#" && word === undefined) comment = true;
    else if (char === "<" || char === ">") {
      // Digits before a redirection name what it redirects.
      if (/^\d+$/.test(word ?? "")) word = undefined;
      endWord();
      redirects = true;
    } else if (/[;|\n]/.test(char) || (char === "&" && previous !== ">"))
      endCommand();
    else if (/\s/.test(char)) endWord();
    else add(char);
    previous = char;
  }
  endWord();
  // A quote the line never closes is no quote to the shell, as in a comment or a here-document, so
  // what follows it is read again as commands.
  return quote ? [...commands, ...shellCommands(quoted)] : commands;
}

// What a command line does to node_modules, from nothing to the worst: `bare` installs what
// package.json names, `fetch` adds packages, `outside` adds one from outside the npm registry and
// `runner` fetches a package to run it.
const INSTALL_KINDS = ["none", "bare", "fetch", "outside", "runner"] as const;
type InstallKind = (typeof INSTALL_KINDS)[number];
// Words a shell reads before the program's name, which leave that program what runs.
const KEYWORDS = new Set("{ ! if then elif else do while until".split(" "));
const RUNS_ANOTHER = new Set(["time", "env", "command", "exec", "nohup"]);
const SHELLS = new Set(["sh", "bash", "zsh"]);
const RUNNERS = new Set(["bunx", "npx", "pnpx"]);
// Each package manager, with its flags whose value is a place in the project and not a package.
const MANAGERS = new Map<string, string[]>([
  [
    "bun",
    "--cwd --filter -F --cache-dir --config -c --cafile --env-file".split(" "),
  ],
  ["npm", []],
  ["pnpm", []],
  ["yarn", []],
]);
const RUNNER_SUBCOMMANDS = new Set("x exec dlx create upgrade link".split(" "));
const INSTALL_SUBCOMMANDS = new Set("install i add a ci update".split(" "));
const BARE_SUBCOMMANDS = new Set(["install", "i", "ci"]);
const isFlag = (word: string | undefined) => word?.startsWith("-") === true;
const isGated = (word: string) =>
  RUNNERS.has(basename(word)) ||
  SHELLS.has(basename(word)) ||
  MANAGERS.has(basename(word));
// A name the registry resolves, at a version or not. A source of any other kind holds a : or a /.
const REGISTRY_SPEC = /^(@[\w.~-]+\/)?[\w.~-]+(@[^/:\s]+)?$/;
const SHELL_SUBSTITUTION = /\$\(|`/;

function commandInstallKind(command: string[], depth: number): InstallKind {
  const first = command.findIndex(
    (word) => !KEYWORDS.has(word) && !/^\w+=/.test(word),
  );
  // A program that runs another takes options of its own first, so what it runs is the first
  // word after it that names a program this gate reads.
  const start = RUNS_ANOTHER.has(basename(command[first] ?? ""))
    ? command.findIndex((word, at) => at > first && isGated(word))
    : first;
  const program = command[start];
  if (program === undefined) return "none";
  const args = command.slice(start + 1);
  const name = basename(program);
  if (RUNNERS.has(name)) return "runner";
  if (name === "eval") return installKind(args.join(" "), depth + 1);
  if (SHELLS.has(name)) {
    const flag = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/i.test(arg));
    const script = args.slice(flag + 1).find((arg) => !isFlag(arg));
    return flag < 0 || script === undefined
      ? "none"
      : installKind(script, depth + 1);
  }
  const placeFlags = MANAGERS.get(name);
  if (placeFlags === undefined) return "none";
  // A word after a flag may be that flag's value, as in `bun --cwd client install`, so it is the
  // subcommand only when it names one that installs.
  const at = args.findIndex(
    (arg, index) =>
      RUNNER_SUBCOMMANDS.has(arg) ||
      INSTALL_SUBCOMMANDS.has(arg) ||
      (!isFlag(arg) && !isFlag(args[index - 1])),
  );
  const subcommand = args[at];
  if (subcommand === undefined) return "none";
  const rest = args.slice(at + 1);
  // `bun run install` runs the project's own install script, which is checked as a bare install.
  if (subcommand === "run")
    return rest.find((arg) => !isFlag(arg)) === "install" ? "bare" : "none";
  if (RUNNER_SUBCOMMANDS.has(subcommand)) return "runner";
  if (!INSTALL_SUBCOMMANDS.has(subcommand)) return "none";
  // A word beside the subcommand is a package unless it is a flag or names a place in the project,
  // and any other flag may hold a source, as `--registry=` does before the subcommand or after it.
  const beside = args.toSpliced(at, 1);
  const packages = beside.flatMap((arg, index) => {
    const [flag = "", ...values] = arg.split("=");
    if (
      placeFlags.includes(flag) ||
      placeFlags.includes(beside[index - 1] ?? "")
    )
      return [];
    return isFlag(arg) ? values : [arg];
  });
  if (packages.some((spec) => !REGISTRY_SPEC.test(spec))) return "outside";
  // Only `bun install` with nothing before or after it but flags stays available in the shell.
  return name === "bun" &&
    at === 0 &&
    !packages.length &&
    BARE_SUBCOMMANDS.has(subcommand)
    ? "bare"
    : "fetch";
}

// A shell given a command line with `-c` is read too, to this many shells deep; one deeper is
// refused as a runner is.
const SHELL_DEPTH = 3;

function installKind(line: string, depth = 0): InstallKind {
  if (depth > SHELL_DEPTH) return "runner";
  const kinds = shellCommands(line).map((command) =>
    commandInstallKind(command, depth),
  );
  return INSTALL_KINDS.findLast((kind) => kinds.includes(kind)) ?? "none";
}
export const Manifest = type({
  "name?": "string",
  "dependencies?": "Record<string, string>",
  "devDependencies?": "Record<string, string>",
  "optionalDependencies?": "Record<string, string>",
  "peerDependencies?": "Record<string, string>",
});
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Whether a command line installs packages, by any form, so it changes what node_modules holds. */
export function installsPackages(command: string) {
  return installKind(command) !== "none";
}

async function readPackageJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (
      (hasCode(error) && error.code === "ENOENT") ||
      error instanceof SyntaxError
    )
      return undefined;
    throw error;
  }
}

export async function readManifest(path: string) {
  const manifest = Manifest(await readPackageJson(path));
  return manifest instanceof type.errors ? undefined : manifest;
}

export const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;
const INSTALLED_FIELDS = new Set<string>(DEPENDENCY_FIELDS);
// Bun resolves the specs in these fields too, so the source check reads them as well.
const SOURCE_FIELDS = [...DEPENDENCY_FIELDS, "overrides", "resolutions"];
const Lockfile = type({ "workspaces?": type({ "[string]": Manifest }) });

/** The packages bun.lock records as installed for some package of the workspace. */
export async function installedPackages(workspace: string) {
  const names = new Set<string>();
  let parsed: unknown;
  try {
    parsed = Bun.JSONC.parse(
      await readFile(join(workspace, "bun.lock"), "utf8"),
    );
  } catch (error) {
    if (
      (hasCode(error) && error.code === "ENOENT") ||
      error instanceof SyntaxError
    )
      return names;
    throw error;
  }
  const lock = Lockfile(parsed);
  if (lock instanceof type.errors) return names;
  for (const manifest of Object.values(lock.workspaces ?? {}))
    for (const field of DEPENDENCY_FIELDS)
      for (const name of Object.keys(manifest[field] ?? {})) names.add(name);
  return names;
}

/** The package.json of the workspace and of each package it holds, as paths within it. */
export async function manifestPaths(workspace: string) {
  // Bun.Glob matches nothing for a brace pattern whose branches hold a "/", so one per layout.
  const paths = await Promise.all(
    ["package.json", "*/package.json", "packages/*/package.json"].map(
      (pattern) =>
        Array.fromAsync(
          new Bun.Glob(pattern).scan({ cwd: workspace, onlyFiles: true }),
        ),
    ),
  );
  return paths.flat();
}

export function createPackageGate(
  resolveWorkspace: (signal: AbortSignal) => Promise<string>,
  executor: ToolRunner,
  approved: (signal: AbortSignal) => Promise<ApprovedPackages>,
) {
  const refuse = (call: ToolCall, content: unknown): ToolResult => ({
    callId: call.id,
    content: JSON.stringify(content),
    isError: true,
  });

  const readWorkspaceDependencies = async (workspace: string) => {
    const registryPackages = new Set<string>();
    const outsideRegistry = new Set<string>();
    // Read unvalidated: Bun installs from a package.json that the Manifest type would reject.
    const packageJsons = await Promise.all(
      (await manifestPaths(workspace)).map((path) =>
        readPackageJson(join(workspace, path)),
      ),
    );
    const specs = packageJsons.filter(isRecord).flatMap((packageJson) =>
      SOURCE_FIELDS.flatMap((field) => {
        const entries = packageJson[field];
        return isRecord(entries)
          ? Object.entries(entries).map(([name, spec]) => ({
              field,
              name,
              spec,
            }))
          : [];
      }),
    );
    for (const { field, name, spec } of specs) {
      if (typeof spec !== "string" || spec.startsWith("workspace:")) continue;
      // An installed name could otherwise point at any alias, git repository, URL or file.
      if (/[:/]/.test(spec)) outsideRegistry.add(`${name}@${spec}`);
      else if (INSTALLED_FIELDS.has(field)) registryPackages.add(name);
    }
    return { registryPackages, outsideRegistry };
  };
  const refuseOutsideRegistry = (call: ToolCall, specs: Set<string>) =>
    refuse(call, {
      code: "package_source_refused",
      packages: [...specs],
      summary:
        "Dependencies come from the npm registry by version; these do not.",
    });

  const install = async (
    call: ToolCall,
    input: PackageInstallInput,
    signal: AbortSignal,
  ): Promise<ToolResult> => {
    // bun add resolves every package.json, not only the packages it is given.
    const { outsideRegistry } = await readWorkspaceDependencies(
      await resolveWorkspace(signal),
    );
    if (outsideRegistry.size)
      return refuseOutsideRegistry(call, outsideRegistry);
    const result = await executor.run(
      {
        id: call.id,
        name: "run_shell",
        arguments: {
          command: `bun add --exact --cwd ${quote(input.workspace)} ${input.packages.map(quote).join(" ")}`,
        },
      },
      signal,
    );
    return { ...result, callId: call.id };
  };

  return {
    handles: (name: string) =>
      name === PACKAGE_INSTALL_TOOL || name === PLANNED_INSTALL_TOOL,
    /** Refuses a command line that fetches packages around the gate. */
    async refuseShell(
      call: ToolCall,
      signal: AbortSignal,
    ): Promise<ToolResult | undefined> {
      const command = call.arguments["command"];
      if (typeof command !== "string") return undefined;
      const kind = installKind(command);
      if (kind === "none") return undefined;
      if (kind === "runner") {
        return refuse(call, {
          code: "package_install_refused",
          summary:
            "Install packages with install_packages, not the shell, then run what they install with bun run, or with app_status when it keeps running.",
        });
      }
      const fetching = kind !== "bare";
      if (fetching && SHELL_SUBSTITUTION.test(command)) {
        return refuse(call, {
          code: "package_install_refused",
          summary:
            "Install packages with install_packages, not the shell, then run what they install with bun run, or with app_status when it keeps running.",
        });
      }
      if (kind === "outside") {
        return refuseOutsideRegistry(call, new Set([command]));
      }
      const workspace = await resolveWorkspace(signal);
      const { registryPackages, outsideRegistry } =
        await readWorkspaceDependencies(workspace);
      if (outsideRegistry.size)
        return refuseOutsideRegistry(call, outsideRegistry);
      if ((await approved(signal)).installsFreely) return undefined;
      if (fetching) {
        return refuse(call, {
          code: "package_install_refused",
          summary:
            "Install packages with install_packages, not the shell, then run what they install with bun run, or with app_status when it keeps running.",
        });
      }
      const installed = await installedPackages(workspace);
      const notYetInstalled = [...registryPackages].filter(
        (name) => !installed.has(name),
      );
      if (!notYetInstalled.length) return undefined;
      return refuse(call, {
        code: "package_install_refused",
        packages: notYetInstalled,
        summary: "Add these packages with install_packages.",
      });
    },
    async run(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
      const input = PackageInstallInput(call.arguments);
      if (input instanceof type.errors)
        return refuse(call, {
          code: "invalid_package_input",
          summary: input.summary,
        });
      if (call.name === PACKAGE_INSTALL_TOOL)
        return install(call, input, signal);
      const { installsFreely, documents } = await approved(signal);
      if (installsFreely) return install(call, input, signal);
      const { install: covered, asks } = plannedInstall(
        input.packages,
        documents.flatMap((document) => document.packages),
      );
      if (!covered.length)
        return refuse(call, {
          code: "package_not_planned",
          packages: asks,
          summary: `No approved document names these at this version, so nothing was installed. Install them with ${PACKAGE_INSTALL_TOOL}.`,
        });
      const allowedBy = [
        ...new Set(
          documents
            .filter((document) =>
              document.packages.some((spec) =>
                covered.some((name) => packageName(name) === packageName(spec)),
              ),
            )
            .map((document) => document.kind.replaceAll("_", " ")),
        ),
      ].join(" and ");
      const result = await install(
        call,
        { workspace: input.workspace, packages: covered },
        signal,
      );
      // After the output, which a failed install opens with its exit code.
      const allowed = `${covered.join(", ")}: allowed by the approved ${allowedBy}, without asking the person.`;
      const left = asks.length
        ? `\nNot installed: ${asks.join(", ")}, which the approved ${allowedBy} does not name at that version; install them with ${PACKAGE_INSTALL_TOOL}.`
        : "";
      return { ...result, content: `${result.content}\n\n${allowed}${left}` };
    },
  };
}
