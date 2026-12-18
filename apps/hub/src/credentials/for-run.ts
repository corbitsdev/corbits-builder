/**
 * A run's tool asking for a credential's material. The run gets it only for a handle its role's
 * tools declare, resolved as `plugin.<handle>` from the run's project up the tenant chain, and every
 * time it does the use is recorded.
 */
import { eq } from "drizzle-orm";
import type { RunRef } from "@corbits-builder/agent-runtime";
import type {
  CredentialMaterial,
  Vault,
} from "@corbits-builder/credential-vault";
import { credentialProvider } from "@corbits-builder/plugin";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import { tenantChainIds } from "../access/index.ts";
import type { Database } from "../db/index.ts";
import { credentialUse, project } from "../db/schema.ts";
import { newId } from "../lib/id.ts";
import { projectOf } from "../runs/labels.ts";

/** The run asked for a handle its role's tools do not declare. */
export class CredentialUndeclaredError extends Error {
  constructor(role: string, handle: string) {
    super(`The role ${role} declares no credential ${handle}`);
    this.name = "CredentialUndeclaredError";
  }
}

/**
 * The saved key is pinned to another origin than its plugin declares. The message is a code the
 * model may read.
 */
export class CredentialOriginError extends Error {
  constructor() {
    super("credential_origin_mismatch");
    this.name = "CredentialOriginError";
  }
}

/** The handles each role's tools declare, from the agents the installed plugins bring. */
export function declaredHandles(
  catalog: Pick<Catalog, "agents">,
): ReadonlyMap<string, ReadonlySet<string>> {
  const byRole = new Map<string, Set<string>>();
  for (const agent of catalog.agents.values()) {
    const handles = byRole.get(agent.role.name) ?? new Set<string>();
    for (const handle of agent.credentials) handles.add(handle);
    byRole.set(agent.role.name, handles);
  }
  return byRole;
}

export function createCredentialsForRun(deps: {
  db: Database["db"];
  vault: Vault;
  catalog: Pick<Catalog, "agents" | "credentials">;
}) {
  const declared = declaredHandles(deps.catalog);

  // A key goes only to the origin the plugin declares for its handle, whatever origin the saved
  // credential names: anyone who may save a key could otherwise point a plugin's tools, and the key
  // they send, at another host. A sign-in's tokens are sent as a bearer token to that origin, so a
  // tool reaches them through the same pinned fetch as a pasted key.
  function pinned(
    handle: string,
    material: CredentialMaterial,
  ): CredentialMaterial | undefined {
    if (
      material.kind !== "oauth" &&
      material.kind !== "http" &&
      material.kind !== "http-header"
    )
      return material;
    const declaration = deps.catalog.credentials.find(
      (each) => each.name === handle,
    );
    if (declaration === undefined || !("origin" in declaration))
      return undefined;
    if (material.kind !== "oauth") {
      if (
        new URL(material.origin).origin !== new URL(declaration.origin).origin
      )
        throw new CredentialOriginError();
      return material;
    }
    return {
      kind: "http",
      origin: declaration.origin,
      token: material.accessToken,
    };
  }

  return async function forRun(
    run: RunRef,
    role: string,
    handle: string,
    callId: string,
  ): Promise<CredentialMaterial | undefined> {
    if (!declared.get(role)?.has(handle))
      throw new CredentialUndeclaredError(role, handle);
    const projectId = projectOf(run);
    const [owner] = await deps.db
      .select({ tenantId: project.tenantId })
      .from(project)
      .where(eq(project.id, projectId));
    if (owner === undefined) return undefined;
    const stored = await deps.vault.resolve(
      await tenantChainIds(deps.db, owner.tenantId),
      credentialProvider(handle),
    );
    if (stored === undefined) return undefined;
    const material = pinned(handle, await deps.vault.material(stored.id));
    if (material === undefined) return undefined;
    // Recorded once per call and handle: a call repeated after a worker crash is one use.
    await deps.db
      .insert(credentialUse)
      .values({
        id: newId("cuse"),
        runId: run.runId,
        projectId,
        handle,
        callId,
        credentialId: stored.id,
      })
      .onConflictDoNothing();
    return material;
  };
}
