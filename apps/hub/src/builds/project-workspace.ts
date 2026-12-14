// The one owner of where a project's workspaces sit on the data volume, and of their lifecycle:
//
//   <dataDir>/workspaces/<projectId>/<slot>/workspace   the tool cwd
//   <dataDir>/workspaces/<projectId>/<slot>/home        the sandbox's $HOME, also its $TMPDIR
//   <dataDir>/workspaces/<projectId>/<slot>/saved       left by a run that closed with its work saved,
//                                                       naming the commit of main its app files are
//
// A workspace belongs to a project slot, not to a run, so installed packages stay between runs. The
// project's saved app, which a session opens its workspace from, is projects/app-repository.ts's.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { openAppRepository } from "@corbits-builder/app-repository";
import { getLogger } from "@corbits-builder/log";
import { hasCode, type Role } from "@corbits-builder/plugin";
import type { SandboxToolchains } from "@corbits-builder/schemas/sandbox";
import { appRepositoryPath } from "../projects/app-repository.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { WorkspaceHost } from "../services.ts";
import {
  createWorkspaceSession,
  type BuildPorts,
  type FinishState,
  type SlotRun,
  type WorkspacePolicy,
  type WorkspaceSession,
} from "./workspace-lifecycle.ts";

const log = getLogger(["corbits-builder", "hub", "workspace"]);

// A slot without this mark may hold what its last run left unsaved, even when no process closed that
// run, as when the hub stopped while the run waited, so the next run starts from the saved app.
const SAVED = "saved";
const OPENED_BY = "opened-by";
// Kept across a re-materialisation, so a run starts with the packages the last one installed.
const KEPT_ON_RESET = new Set(["node_modules"]);

const projectFolder = (dataDir: string, projectId: string) =>
  join(dataDir, "workspaces", encodeURIComponent(projectId));

export const slotFolder = (dataDir: string, projectId: string, slot: string) =>
  join(projectFolder(dataDir, projectId), encodeURIComponent(slot));

export const workspaceDirectory = (
  dataDir: string,
  projectId: string,
  slot: string,
) => join(slotFolder(dataDir, projectId, slot), "workspace");

async function readMark(folder: string, name: string) {
  try {
    return (await readFile(join(folder, name), "utf8")).trim();
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return undefined;
    throw error;
  }
}

// Empties the workspace but for what `keep` names; the folder itself stays, so its path is stable.
async function empty(workspace: string, keep: ReadonlySet<string>) {
  for (const entry of await readdir(workspace))
    if (!keep.has(entry))
      await rm(join(workspace, entry), { recursive: true, force: true });
}

/** The workspace host, with what the coding tools and the browser need of an open slot. */
export interface ProjectWorkspaces extends WorkspaceHost {
  /** The session of the slot whose workspace is this directory, while a run has it open. */
  session(directory: string): WorkspaceSession | undefined;
  /** The open session of the run's slot, while the run has it open. */
  sessionOf(runId: string): WorkspaceSession | undefined;
  /** The finish check's state of the slot's open run. */
  finish(projectId: string, slot: string): FinishState | undefined;
  /** Stops every open slot's sandbox. */
  closeAll(): Promise<void>;
}

export function createProjectWorkspaces(options: {
  dataDir: string;
  ports: BuildPorts;
  toolchains: SandboxToolchains;
  /** The roles whose runs open slots. */
  role: (name: string) => Pick<Role, "workspace"> | undefined;
  /** What the agent playing a role declares of its workspace. */
  policy: (role: string) => Promise<WorkspacePolicy | undefined>;
}): ProjectWorkspaces {
  const { dataDir } = options;
  const sessions = new Map<string, WorkspaceSession>();

  const directoryOf = (projectId: string, slot: string) =>
    workspaceDirectory(dataDir, projectId, slot);

  // Whether an app slot's files are not the project's code as it stands: its last run left work
  // unsaved, or main moved past the commit the slot's files were last versioned as. A design slot
  // keeps what its last run left, which the session reseeds from.
  async function stale(run: SlotRun, folder: string) {
    if ((await options.policy(run.role))?.workspace.kind !== "app")
      return false;
    const saved = await readMark(folder, SAVED);
    if (saved === undefined) return true;
    const repository = await openAppRepository(
      appRepositoryPath(dataDir, run.projectId),
    );
    const head = await repository.head();
    return head !== undefined && head !== saved;
  }

  async function reset(run: SlotRun, folder: string, workspace: string) {
    const declared = options.role(run.role)?.workspace ?? "project";
    if (declared === "run") {
      await empty(workspace, new Set());
      await rm(join(folder, ".workspace-ready"), { force: true });
    } else if (await stale(run, folder)) {
      // The slot's files may be what the last run left unsaved, or an older tree than main, which
      // the hub may have written to since; the app repository's main, which the session writes
      // into an empty workspace, is the project's code.
      await empty(workspace, KEPT_ON_RESET);
    }
    await rm(join(folder, SAVED), { force: true });
  }

  return {
    async open(run) {
      const folder = slotFolder(dataDir, run.projectId, run.slot);
      const directory = directoryOf(run.projectId, run.slot);
      const home = join(folder, "home");
      await mkdir(directory, { recursive: true });
      await mkdir(home, { recursive: true });
      const current = sessions.get(directory);
      if (current?.run.runId === run.runId) return { directory, home };
      if (current) {
        sessions.delete(directory);
        await current.close();
      }
      // A run opening its slot again, as after a worker restart, keeps what it already wrote.
      const fresh = (await readMark(folder, OPENED_BY)) !== run.runId;
      if (fresh) {
        await reset(run, folder, directory);
        await writeFile(join(folder, OPENED_BY), run.runId);
      }
      sessions.set(
        directory,
        createWorkspaceSession({
          run,
          directory,
          home,
          repositoryDirectory: appRepositoryPath(dataDir, run.projectId),
          ports: options.ports,
          toolchains: options.toolchains,
          policy: () => options.policy(run.role),
          fresh,
        }),
      );
      return { directory, home };
    },

    async close(run, outcome) {
      const folder = slotFolder(dataDir, run.projectId, run.slot);
      const directory = directoryOf(run.projectId, run.slot);
      const session = sessions.get(directory);
      let saved = outcome.saved;
      let matched: string | undefined;
      if (session?.run.runId === run.runId) {
        sessions.delete(directory);
        await session.close();
        saved &&= session.saved();
        matched = session.versions()?.matched();
      }
      if (!saved) return;
      try {
        await writeFile(join(folder, SAVED), matched ?? "");
      } catch (error) {
        if (!(hasCode(error) && error.code === "ENOENT")) throw error;
      }
    },

    directoryOf,

    async remove(projectId) {
      const folder = projectFolder(dataDir, projectId);
      for (const [directory, session] of sessions)
        if (directory.startsWith(folder + sep)) {
          sessions.delete(directory);
          await session.close();
        }
      await rm(folder, { recursive: true, force: true });
    },

    session: (directory) => sessions.get(directory),

    sessionOf: (runId) =>
      [...sessions.values()].find((session) => session.run.runId === runId),

    finish: (projectId, slot) =>
      sessions.get(directoryOf(projectId, slot))?.finish(),

    async closeAll() {
      const open = [...sessions.values()];
      sessions.clear();
      for (const session of open)
        try {
          await session.close();
        } catch (error) {
          log.warn("Closing a workspace failed", requestErrorMetadata(error));
        }
    },
  };
}
