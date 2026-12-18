import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type } from "arktype";
import type { AppBuildRefusal } from "@corbits-builder/schemas/app-files";
import {
  declaredProduction,
  type AppFiles,
  type AppProduction,
  type RunHub,
} from "./seam.ts";

// The hub of a publish that runs in a sandbox: the project's values arrive as an argument, the
// saved app is the folder .inputs/app, and what the publish records goes to out/values.json, which
// the coordinator saves once the run ends.

const VALUES_FILE = "out/values.json";
const RELEASE = "publish.release";
const KEEP = "publish.keep";
// The whole run has ten minutes, so each command gets less than that.
const COMMAND_MS = 4 * 60_000;
const MAX_BUILD_BYTES = 512 * 1024 * 1024;

type Command = { run: string; cwd: string };
// Runs one shell line and answers how it ended. Its output goes to stderr, where the agent reads it.
export type Runner = (command: Command) => Promise<"ok" | "failed" | "timeout">;

export const shellRunner: Runner = async ({ run, cwd }) => {
  const child = Bun.spawn(["sh", "-c", run], {
    cwd,
    stdin: "ignore",
    stdout: 2,
    stderr: 2,
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, COMMAND_MS);
  const code = await child.exited;
  clearTimeout(timer);
  return timedOut ? "timeout" : code === 0 ? "ok" : "failed";
};

async function filesUnder(
  root: string,
  folder: string,
  into: Map<string, Uint8Array>,
): Promise<AppBuildRefusal | undefined> {
  for (const entry of await readdir(join(root, folder), {
    withFileTypes: true,
  })) {
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    if (entry.isSymbolicLink()) return "build_path_is_link";
    if (entry.isDirectory()) {
      const refused = await filesUnder(root, path, into);
      if (refused !== undefined) return refused;
    } else if (entry.isFile()) {
      into.set(path, new Uint8Array(await readFile(join(root, path))));
    }
  }
  return undefined;
}

/** The saved app's files, or undefined while the folder is missing. */
async function readApp(folder: string) {
  const files = new Map<string, Uint8Array>();
  try {
    const refused = await filesUnder(folder, "", files);
    return refused === undefined ? files : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

// The project's value holds a release's version as a whole number, and the publish logic reads it as
// text, as main's contract does.
function releaseVersion(
  value: unknown,
  convert: (version: unknown) => unknown,
): unknown {
  if (typeof value !== "object" || value === null || !("version" in value))
    return value;
  return { ...value, version: convert(value.version) };
}

export type SandboxHubOptions = {
  // The sandbox's working folder, holding .inputs/app and out.
  workspace: string;
  // The saved app's version, as the number the agent's prompt gives.
  version: number;
  // The project values the agent was given.
  values: Readonly<Record<string, unknown>>;
  run?: Runner;
};

export function sandboxHub({
  workspace,
  version,
  values: given,
  run = shellRunner,
}: SandboxHubOptions): RunHub {
  const values: Record<string, unknown> = { ...given };
  const appFolder = join(workspace, ".inputs", "app");
  const saved = String(version);

  const record = async (made: Readonly<Record<string, unknown>>) => {
    const file = join(workspace, VALUES_FILE);
    let written: Record<string, unknown> = {};
    try {
      const text = JSON.parse(await readFile(file, "utf8")) as unknown;
      if (typeof text === "object" && text !== null && !Array.isArray(text))
        written = text as Record<string, unknown>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const [name, value] of Object.entries(made)) {
      values[name] = value;
      // The keep link and the account's token never reach the sandbox: Builder's credential proxy
      // records the link itself when the account is made, and what this run holds is a stand-in.
      if (name === KEEP && value !== null) continue;
      written[name] =
        name === RELEASE
          ? releaseVersion(value, (each) => Number(each))
          : value;
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(written, null, 2)}\n`);
  };

  return {
    values: async (names) =>
      Object.fromEntries(
        names.map((name) => [
          name,
          name === RELEASE
            ? releaseVersion(values[name] ?? null, String)
            : (values[name] ?? null),
        ]),
      ),
    record,
    source: async () => {
      const files = await readApp(appFolder);
      return files === undefined ? undefined : { version: saved, files };
    },
    build: async (paths): Promise<AppFiles | { refused: AppBuildRefusal }> => {
      const production: AppProduction | undefined = (() => {
        const declared = declaredProduction(values);
        return declared instanceof type.errors ? undefined : declared;
      })();
      if (production === undefined)
        return { refused: "stack_production_missing" };
      const copy = await mkdtemp(join(tmpdir(), "cloudflare-publish-"));
      try {
        // The install and build leave node_modules and build output behind, so they run in a copy.
        await cp(appFolder, copy, { recursive: true });
        for (const [command, refusal] of [
          [production.install, "install_failed"],
          [production.build, "build_failed"],
        ] as const) {
          const ended = await run({ run: command, cwd: copy });
          if (ended === "timeout") return { refused: "build_timed_out" };
          if (ended === "failed") return { refused: refusal };
        }
        const files = new Map<string, Uint8Array>();
        let bytes = 0;
        for (const path of paths) {
          let found;
          try {
            found = await lstat(join(copy, path));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT")
              return { refused: "build_path_missing" };
            throw error;
          }
          if (found.isSymbolicLink()) return { refused: "build_path_is_link" };
          if (found.isDirectory()) {
            const inside = new Map<string, Uint8Array>();
            const refused = await filesUnder(copy, path, inside);
            if (refused !== undefined) return { refused };
            for (const [each, data] of inside) files.set(each, data);
          } else {
            files.set(path, new Uint8Array(await readFile(join(copy, path))));
          }
        }
        for (const data of files.values()) bytes += data.byteLength;
        if (bytes > MAX_BUILD_BYTES)
          return { refused: "build_output_too_large" };
        return { version: saved, files };
      } finally {
        await rm(copy, { recursive: true, force: true });
      }
    },
    // The sandbox cannot write into the saved app, so the publish goes out as the app was read.
    saveFolder: async () => ({ refused: "folder_not_writable" }),
  };
}
