// Guests are macOS VMs on a Mac that Orchard drives; the hub only speaks HTTP to Orchard.
import { createHash, randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { type } from "arktype";
import type {
  DestroySidecarRequest,
  DestroySidecarResult,
  EnsureSidecarRequest,
  EnsureSidecarResult,
  SidecarProvisioner,
  SidecarProvisionerHost,
} from "@intx/hub-sessions";
import type { AdapterManifest, SidecarView } from "@intx/types";
import { createSerialQueue } from "../lib/serial-queue.ts";
import { errorText } from "../sidecar/error-text.ts";
import {
  OrchardError,
  OrchardUnreachableError,
  type OrchardEngine,
} from "./orchard-engine.ts";
import { manifestForSidecar, type SidecarRoot } from "./sidecar-root.ts";

const GUEST_DATA_DIR = "/Users/admin/sidecar-data";
const GUEST_HOME = "/Users/admin";
// Orchard names hold at most 63 letters, digits and dashes, so each id becomes a short digest: 64
// bits keep an allocation's and a sidecar's apart, and the hub's 32 keep hubs sharing an Orchard apart.
const HUB_KEY_LENGTH = 8;
const ID_KEY_LENGTH = 16;
const SIDECAR_ENTRY = "apps/sidecar/src/index.ts";
const VM_NAME = /^cb-([0-9a-f]{8})-([0-9a-f]{16})-(\d+)-([0-9a-f]{16})$/;
export const TART_PROVISIONER_ID = "tart";
export const TART_UNAVAILABLE_MESSAGE =
  "Tart is not running on this Mac, so macOS work cannot start. Install it with `brew install cirruslabs/cli/tart openai/tools/orchard`, start it with `orchard dev`, and try again.";

const Vm = type({ name: "string", "status?": "string" });
type Vm = typeof Vm.infer;
const Listed = type("unknown[]");

type TartVm = {
  readonly name: string;
  readonly status: string | undefined;
  readonly allocationKey: string;
  readonly generation: number;
  readonly sidecarKey: string;
};

type CreateTartSidecarProvisionerOpts = {
  readonly orchard: OrchardEngine;
  /** Prefixes every VM name, so hubs sharing an Orchard never touch each other's guests. */
  readonly hubId: string;
  /** A Tart VM name or OCI reference the Orchard worker clones for each sidecar. */
  readonly image: string;
  /** Where the image holds Bun. */
  readonly bunPath: string;
  /** This checkout on the hub, and where the image holds its copy with its packages installed. */
  readonly root: SidecarRoot;
  readonly adapterManifest: AdapterManifest;
  readonly sshAllowPrivateAddresses: boolean;
  /** Where guests reach the hub; unset, the address the hub offers in each request. */
  readonly hubWebSocketUrl?: string;
  readonly log: (entry: Record<string, unknown>) => void;
};

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function nameKey(id: string, length = ID_KEY_LENGTH): string {
  return createHash("sha256").update(id).digest("hex").slice(0, length);
}

export function tartVmName(
  hubId: string,
  allocationId: string,
  generation: number,
  sidecarId: string,
): string {
  return `cb-${nameKey(hubId, HUB_KEY_LENGTH)}-${nameKey(allocationId)}-${String(generation)}-${nameKey(sidecarId)}`;
}

function parseVm(vm: Vm, hubId: string): TartVm | undefined {
  const match = VM_NAME.exec(vm.name);
  if (match === null || match[1] !== nameKey(hubId, HUB_KEY_LENGTH))
    return undefined;
  const [, , allocationKey = "", generation = "", sidecarKey = ""] = match;
  return {
    name: vm.name,
    status: vm.status,
    allocationKey,
    generation: Number(generation),
    sidecarKey,
  };
}

/** The startup script Orchard runs in the guest; Orchard exports `env` before it. */
export function tartStartupScript(bunPath: string, repoPath: string): string {
  return [
    `export PATH=${shellQuote(dirname(bunPath))}:"$PATH"`,
    `cd ${shellQuote(`${repoPath}/vendor/interchange`)}`,
    `exec ${shellQuote(bunPath)} --conditions=intx-src ${SIDECAR_ENTRY}`,
  ].join("\n");
}

function isDestroyedBy(vm: TartVm, request: DestroySidecarRequest): boolean {
  if (vm.generation < request.generation) return true;
  return (
    vm.generation === request.generation &&
    vm.sidecarKey === nameKey(request.sidecarId)
  );
}

function rejectionFor(error: unknown): EnsureSidecarResult | undefined {
  if (error instanceof OrchardUnreachableError)
    return {
      kind: "rejected",
      code: "tart_unavailable",
      message: TART_UNAVAILABLE_MESSAGE,
      retryable: false,
    };
  if (error instanceof OrchardError && [401, 403].includes(error.status))
    return {
      kind: "rejected",
      code: "tart_unauthorized",
      message:
        "Orchard refused the hub's service account. Check SIDECAR_TART_ORCHARD_ACCOUNT and SIDECAR_TART_ORCHARD_TOKEN.",
      retryable: false,
    };
  return undefined;
}

/**
 * One Orchard VM per sidecar, cloned from `image`, named after this hub, the
 * allocation, the generation and the sidecar id, so Orchard holds all state.
 */
export function createTartSidecarProvisioner({
  orchard,
  hubId,
  image,
  bunPath,
  root,
  adapterManifest,
  sshAllowPrivateAddresses,
  hubWebSocketUrl,
  log,
}: CreateTartSidecarProvisionerOpts): SidecarProvisioner {
  const guestManifest = JSON.stringify(
    manifestForSidecar(adapterManifest, root),
  );
  // A late ensure the hub stopped waiting for still finishes before the destroy that follows it.
  const queue = createSerialQueue();
  let caughtUp: Promise<void> = Promise.resolve();

  async function listVms(signal?: AbortSignal): Promise<TartVm[]> {
    const listed = Listed.assert(
      await orchard.request("GET", "/vms", { signal }),
    );
    const vms: TartVm[] = [];
    for (const value of listed) {
      const vm = Vm(value);
      if (vm instanceof type.errors) continue;
      const parsed = parseVm(vm, hubId);
      if (parsed !== undefined) vms.push(parsed);
    }
    return vms;
  }

  async function listAllocation(
    allocationId: string,
    signal?: AbortSignal,
  ): Promise<TartVm[]> {
    const vms = await listVms(signal);
    const key = nameKey(allocationId);
    return vms.filter((vm) => vm.allocationKey === key);
  }

  async function deleteVm(name: string, signal?: AbortSignal): Promise<void> {
    try {
      await orchard.request("DELETE", `/vms/${name}`, { signal });
    } catch (error) {
      if (!(error instanceof OrchardError) || error.status !== 404) throw error;
    }
  }

  // Orchard marks a guest failed when its sidecar exits non-zero; nothing restarts it.
  async function reportVanished(host: SidecarProvisionerHost): Promise<void> {
    let sidecars: readonly SidecarView[];
    let present: Set<string>;
    try {
      sidecars = await host.listSidecars();
      const vms = await listVms();
      present = new Set(
        vms.filter((vm) => vm.status !== "failed").map((vm) => vm.sidecarKey),
      );
    } catch (error) {
      log({
        level: "warn",
        msg: "tart_sidecar_catch_up_failed",
        error: errorText(error),
      });
      return;
    }
    for (const { sidecarId } of sidecars) {
      if (present.has(nameKey(sidecarId))) continue;
      try {
        const report = await host.sidecarStopped(sidecarId, {
          endReconnectWindow: true,
        });
        log({
          level: "info",
          msg: "tart_sidecar_vanished",
          sidecarId,
          report: report.kind,
        });
      } catch (error) {
        log({
          level: "error",
          msg: "tart_sidecar_report_failed",
          sidecarId,
          error: errorText(error),
        });
      }
    }
  }

  function vmBody(request: EnsureSidecarRequest) {
    return {
      name: tartVmName(
        hubId,
        request.allocationId,
        request.generation,
        request.sidecarId,
      ),
      image,
      headless: true,
      startup_script: {
        transport: "tart-guest-agent",
        script_content: tartStartupScript(bunPath, root.sidecar),
        env: {
          HOME: GUEST_HOME,
          HUB_WS_URL: hubWebSocketUrl ?? request.hubWebSocketUrl,
          SIDECAR_ID: request.sidecarId,
          SIDECAR_TOKEN: request.token,
          SIDECAR_DATA_DIR: GUEST_DATA_DIR,
          // Each guest has its own disk, so a fresh key per guest never meets older sealed state.
          SIDECAR_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
          SIDECAR_ADAPTER_MANIFEST: guestManifest,
          SIDECAR_SSH_ALLOW_PRIVATE_ADDRESSES: String(sshAllowPrivateAddresses),
        },
      },
    };
  }

  async function create(request: EnsureSidecarRequest): Promise<string> {
    const body = vmBody(request);
    try {
      await orchard.request("POST", "/vms", { body, signal: request.signal });
    } catch (error) {
      // The same name is the same allocation, generation and sidecar: an earlier attempt created it.
      if (!(error instanceof OrchardError) || error.status !== 409) throw error;
    }
    return body.name;
  }

  async function ensureSidecar(
    request: EnsureSidecarRequest,
  ): Promise<EnsureSidecarResult> {
    await caughtUp;
    request.signal?.throwIfAborted();
    let vms: TartVm[];
    try {
      vms = await listAllocation(request.allocationId, request.signal);
    } catch (error) {
      const rejection = rejectionFor(error);
      if (rejection === undefined) throw error;
      return rejection;
    }
    const observed = Math.max(0, ...vms.map((vm) => vm.generation));
    if (request.generation < observed)
      return {
        kind: "rejected",
        code: "stale_generation",
        message: `Generation ${String(request.generation)} is older than ${String(observed)}`,
        retryable: false,
      };
    const sidecarKey = nameKey(request.sidecarId);
    const existing = vms.find(
      (vm) =>
        vm.generation === request.generation && vm.sidecarKey === sidecarKey,
    );
    if (existing !== undefined)
      return { kind: "accepted", externalRef: existing.name };
    return { kind: "accepted", externalRef: await create(request) };
  }

  async function destroySidecar(
    request: DestroySidecarRequest,
  ): Promise<DestroySidecarResult> {
    const doomed = (
      await listAllocation(request.allocationId, request.signal)
    ).filter((vm) => isDestroyedBy(vm, request));
    for (const vm of doomed) await deleteVm(vm.name, request.signal);
    const remaining = (
      await listAllocation(request.allocationId, request.signal)
    ).filter((vm) => isDestroyedBy(vm, request));
    if (remaining.length > 0)
      throw new Error(`Tart VMs for ${request.allocationId} are still present`);
    return { kind: "destroyed", cleanup: "confirmed" };
  }

  return {
    id: TART_PROVISIONER_ID,
    apiVersion: 2,
    bindingFingerprint: `tart:v2:${orchard.url}:${hubId}:${image}`,
    capabilities: [
      { capability: "runtime:posix", state: "available" },
      { capability: "runtime:macos", state: "available" },
      { capability: "isolation:workload", state: "blocked" },
    ],
    attach(host) {
      caughtUp = reportVanished(host);
    },
    ensure(request) {
      return queue.enqueue(() => ensureSidecar(request));
    },
    destroy(request) {
      return queue.enqueue(() => destroySidecar(request));
    },
  };
}
