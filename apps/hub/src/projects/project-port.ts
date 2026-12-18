// The coordinator's project session reads and writes the project through the hub's features: its
// documents, checks, plan, values and credentials, each as the coordinator run's caller.
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import {
  DesignBundle,
  type ArtifactListItem,
} from "@corbits-builder/schemas/artifact";
import type { Filed } from "@corbits-builder/plugin";
import type { ArtifactService } from "../artifacts/service.ts";
import { DESIGN_STYLES } from "../artifacts/design-tweaks.ts";
import { inputFileName, isInputKind, startHere } from "../config/inputs.ts";
import { agentDecidesApprovals } from "../config/preferences.ts";
import type { Actor } from "../lib/actor.ts";
import type { PlanService } from "../plans/service.ts";
import type { createRunPlan } from "../plans/run-plan.ts";
import { CATALOG, catalogFor } from "../plugins/catalog.ts";
import type { Checks } from "../plugins/checks.ts";
import { personFacts } from "../plugins/facts.ts";
import { readProjectValues } from "../values/project-values.ts";
import type { ProjectRuns } from "./project-runs.ts";
import type { AssignmentContext, ProjectPort } from "./project-session.ts";

export type ProjectPortDeps = {
  readonly artifacts: Pick<
    ArtifactService,
    "documents" | "read" | "projectState"
  >;
  readonly runs: Pick<ProjectRuns, "managesProject">;
  readonly checks: Pick<Checks, "latest">;
  readonly plans: Pick<
    PlanService,
    "readPlan" | "workStanding" | "following" | "setFollowing"
  >;
  readonly runPlan: Pick<ReturnType<typeof createRunPlan>, "save">;
  /** Runs one of a plugin's checks as the caller, waiting for its result. */
  runCheck(
    caller: Actor,
    projectId: string,
    check: { plugin: string; action: string; input?: unknown },
  ): ReturnType<Checks["run"]>;
  hasCredential(projectId: string, name: string): Promise<boolean>;
};

/** The project as it stands when a run's assignment is written, from the documents filed in it. */
export function filedOf(
  read: ProjectPortDeps["artifacts"]["read"],
  caller: Actor,
  projectId: string,
  listed: readonly ArtifactListItem[],
): Filed {
  const versions = new Map<
    string,
    { artifactId: string; version: number; sha256: string }
  >();
  for (const { kind, artifactId, version, sha256 } of listed)
    if (kind !== "design_option")
      versions.set(kind, { artifactId, version, sha256 });
  const byId = (artifactId: string) => {
    const found = listed.find((each) => each.artifactId === artifactId);
    if (!found) throw new Error(`${artifactId} is not filed`);
    return found;
  };
  return {
    versions,
    approved: (kind) => {
      const current = versions.get(kind);
      return current && byId(current.artifactId).approvedVersion;
    },
    document: ({ artifactId }) => {
      const document = byId(artifactId);
      return {
        kind: document.kind,
        title: document.title,
        path: INPUTS_DIRECTORY + "/" + inputFileName(document),
      };
    },
    design: async ({ artifactId, version }) => {
      const { title, content } = await read(caller, projectId, {
        artifactId,
        version,
      });
      const { files } = DesignBundle.assert(JSON.parse(content));
      const tokens = files["DESIGN.md"];
      if (tokens === undefined) throw new Error(`${title} has no DESIGN.md`);
      const styles = files[DESIGN_STYLES];
      return { title, tokens, ...(styles === undefined ? {} : { styles }) };
    },
    startHere: (kinds, design) => {
      const unknown = kinds.find((kind) => !isInputKind(kind));
      if (unknown !== undefined)
        throw new Error(`${unknown} is not a document Builder stages`);
      const staged = kinds.filter(isInputKind).flatMap((kind) => {
        const current = versions.get(kind);
        return current ? [{ kind, version: current.version }] : [];
      });
      const designVersion = design
        ? versions.get("design")?.version
        : undefined;
      if (staged.length === 0 && designVersion === undefined) return undefined;
      return startHere(staged, designVersion);
    },
  };
}

/**
 * The port of the coordinator run whose calls act as `callerOf`'s Actor, read once, on the first
 * call that needs it.
 */
export function projectPort(
  deps: ProjectPortDeps,
  callerOf: () => Promise<Actor>,
  projectId: string,
): ProjectPort {
  const { artifacts, checks, plans } = deps;
  let read: Promise<Actor> | undefined;
  const actor = () => (read ??= callerOf());
  const catalog = async () =>
    catalogFor(await artifacts.projectState(await actor(), projectId));
  return {
    async state() {
      const { records, listed, facts } = await checks.latest(
        await actor(),
        projectId,
      );
      return {
        facts,
        personFacts: personFacts(listed.artifacts),
        asksApprovals: !agentDecidesApprovals(listed.preferences),
        checks: records,
        preferences: listed.preferences,
        artifacts: listed.artifacts.map(({ kind, title }) => ({
          kind,
          title,
        })),
      };
    },
    async values(names) {
      const caller = await actor();
      return readProjectValues(
        names,
        await artifacts.projectState(caller, projectId),
        CATALOG.values,
        await deps.runs.managesProject(caller, projectId),
      );
    },
    check: async (action, input) =>
      deps.runCheck(await actor(), projectId, {
        plugin: action.plugin,
        action: action.action,
        input,
      }),
    following: async () => plans.following(await actor(), projectId),
    setFollowing: async (handles) =>
      plans.setFollowing(await actor(), projectId, handles),
    plan: async () =>
      (
        await plans.readPlan({
          actor: await actor(),
          projectId,
          catalog: await catalog(),
          asking: [],
        })
      ).read,
    savePlan: async (steps) =>
      deps.runPlan.save(await actor(), projectId, { steps }),
    hasCredential: (name) => deps.hasCredential(projectId, name),
    workStanding: async (work) =>
      plans.workStanding(await actor(), projectId, work, await catalog()),
    async assignmentContext(): Promise<AssignmentContext> {
      const caller = await actor();
      const listed = await artifacts.documents(caller, projectId);
      return {
        filed: filedOf(artifacts.read, caller, projectId, listed.artifacts),
        preferences: listed.preferences,
      };
    },
  };
}
