// What the hub's tools need of hub features beyond HubServices, each as the one call a tool makes.
// Composition wires them from the features that own the data; a tool never reaches a table itself.
// A refusal a feature means for the run to read is a RequestError, as its routes throw.
import type { RunRef, SpawnRequest } from "@corbits-builder/agent-runtime";
import type { AppFiles } from "@corbits-builder/plugin/run-hub";
import type { Project } from "@corbits-builder/plugin-host/coordinator";
import type {
  ArtifactContent,
  ArtifactList,
  ArtifactRef,
  DocumentWrite,
} from "@corbits-builder/schemas/artifact";
import type { DiscoverContext } from "@corbits-builder/schemas/plan";
import type {
  ServerKeyBind,
  ServerKeyRevoked,
  ServerKeyState,
} from "@corbits-builder/schemas/settings";
import type { Actor } from "@corbits-builder/run-control";

/**
 * A run's call as the hub acts on it: the run, who it acts as, and the project it is in. The
 * project's tenant is the hub's to resolve, never a run label's.
 */
export type RunScope = {
  readonly run: RunRef;
  readonly actor: Actor;
  readonly projectId: string;
};

/**
 * The owner of the server keys a run of a plugin makes in its project. The hub keeps them in the
 * project's own tenant, so two projects of a workspace never share one.
 */
export type ServerKeyOwner = {
  readonly projectId: string;
  readonly issuer: string;
};

export interface HostPorts {
  readonly projects: {
    /**
     * The coordinator's project for one tool call. Its `start` admits each run through
     * `HubServices.delegation.admit` with this call's id, so a call run twice starts nothing twice.
     */
    coordinatorProject(scope: RunScope, callId: string): Project<SpawnRequest>;
    /** What discover reads of the project: facts, checks, plan steps, values and plugin settings. */
    discoverContext(scope: RunScope): Promise<DiscoverContext>;
  };
  readonly documents: {
    /** The project's documents and runs as read_artifact lists them. */
    list(scope: RunScope): Promise<ArtifactList>;
    /** One document by kind or artifact id, at a version or the current one. */
    read(
      scope: RunScope,
      target: string,
      version: number | undefined,
    ): Promise<ArtifactContent>;
    /**
     * Files the next version of the project's document of this kind, as the artifacts service
     * checks and writes any artifact a run files. Whether the run may file the kind is its caller's
     * to decide.
     */
    file(
      scope: RunScope,
      document: typeof DocumentWrite.infer,
    ): Promise<ArtifactRef>;
  };
  readonly values: {
    /** Each named project value as stored, null where the project has none. */
    read(
      scope: RunScope,
      names: readonly string[],
    ): Promise<Readonly<Record<string, unknown>>>;
    /**
     * The project's plugin selections by name. They pick the catalog a run's action is resolved in,
     * so they are read for every run, whatever its action reads.
     */
    selections(
      scope: RunScope,
      names: readonly string[],
    ): Promise<Readonly<Record<string, unknown>>>;
    /** Checks each value against its declared type, stores them, and reads them back. */
    save(
      scope: RunScope,
      values: Readonly<Record<string, unknown>>,
    ): Promise<Readonly<Record<string, unknown>>>;
  };
  readonly app: {
    /** The saved app's files; undefined without one. */
    files(scope: RunScope): Promise<AppFiles | undefined>;
    /** The saved app built for production, only the paths named; a refusal is a RequestError. */
    build(
      scope: RunScope,
      paths: readonly string[],
      signal: AbortSignal,
    ): Promise<AppFiles>;
    /** Saves files into one folder of the saved app; a refusal is a RequestError. */
    saveFolder(
      scope: RunScope,
      folder: string,
      files: Readonly<Record<string, string>>,
    ): Promise<{ version: string }>;
  };
  readonly serverKeys: {
    key(owner: ServerKeyOwner, name: string): Promise<ServerKeyState>;
    state(owner: ServerKeyOwner, name: string): Promise<ServerKeyState>;
    bind(
      owner: ServerKeyOwner,
      name: string,
      server: ServerKeyBind,
    ): Promise<ServerKeyState>;
    revoke(owner: ServerKeyOwner, name: string): Promise<ServerKeyRevoked>;
  };
}
