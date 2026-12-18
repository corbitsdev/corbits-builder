import { mediateSsh } from "@corbits-builder/credential-vault/mediation";
import type { HubServices } from "@corbits-builder/hub/services";

type RunRef = Parameters<HubServices["credentials"]["forRun"]>[0];

/**
 * What one command on a server answers through the ssh credential a run of `role` is given for
 * `handle`, as the worker hands it to the run's tools: resolved for the run up its project's
 * tenants, then mediated to the server it names.
 */
export async function runOnServer(
  services: Pick<HubServices, "credentials">,
  run: RunRef,
  role: string,
  handle: string,
) {
  const material = await services.credentials.forRun(
    run,
    role,
    handle,
    `call-${crypto.randomUUID()}`,
  );
  if (material === undefined) throw new Error(`${handle} is not bound`);
  if (material.kind !== "ssh") throw new Error(`${handle} is not an ssh key`);
  return mediateSsh(material, { allowPrivateAddresses: true }).exec(
    ["uptime"],
    { timeoutMs: 10_000 },
  );
}
