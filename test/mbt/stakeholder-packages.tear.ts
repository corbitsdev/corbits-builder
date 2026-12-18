import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { zip } from "../../packages/zip/src/index.ts";
import type { ProjectDocuments } from "../../packages/plugin-ui/src/screen.ts";
import {
  clearFailedPackage,
  readPackages,
  type Packages,
} from "../../plugins/stakeholder-approvals/src/resources.tsx";

type VersionStatus = "valid" | "http_422" | "bad_manifest" | "transient_5xx";

type ProjectSlot = {
  versions: VersionStatus[];
  fetchCounts: Map<number, number>;
  retryCounts: Map<number, number>;
  loader: ProjectDocuments["packageZip"];
  lastReadTo: number;
  lastResult: Packages | null;
};

type PackageApp = {
  projects: [ProjectSlot, ProjectSlot];
};

type PackageAction =
  | { kind: "publish"; project: 0 | 1; status: VersionStatus }
  | { kind: "read"; project: 0 | 1; to: number }
  | { kind: "retry"; project: 0 | 1; version: number };

type ProjectSnapshot = {
  versions: readonly VersionStatus[];
  fetchCounts: readonly (readonly [number, number])[];
  retryCounts: readonly (readonly [number, number])[];
  lastReadTo: number;
  bundleKeys: readonly number[];
  failureKeys: readonly number[];
};

type PackageSnapshot = {
  projects: readonly [ProjectSnapshot, ProjectSnapshot];
};

const VALID_ZIP = new File(
  [
    await zip([
      {
        path: "manifest.json",
        data: JSON.stringify({
          audience: "Alice (CTO)",
          decisionNeeded: "Approve launch",
        }),
      },
      { path: "index.html", data: "<h1>Deck</h1>" },
    ]),
  ],
  "valid.zip",
  { type: "application/zip" },
);

const BAD_MANIFEST_ZIP = new File(
  [
    await zip([
      { path: "manifest.json", data: JSON.stringify({ audience: "" }) },
    ]),
  ],
  "bad.zip",
  { type: "application/zip" },
);

function makeProjectSlot(): ProjectSlot {
  const versions: VersionStatus[] = [];
  const fetchCounts = new Map<number, number>();
  const retryCounts = new Map<number, number>();
  const loader: ProjectDocuments["packageZip"] = async (version) => {
    const attempt = (fetchCounts.get(version) ?? 0) + 1;
    fetchCounts.set(version, attempt);
    const status = versions[version - 1];
    if (status === "valid") return VALID_ZIP;
    if (status === "bad_manifest") return BAD_MANIFEST_ZIP;
    if (status === "transient_5xx") {
      if (attempt >= 2) return VALID_ZIP;
      throw new Error(`503 transient_error v${String(version)}`);
    }
    throw new Error(`422 invalid_approval_package v${String(version)}`);
  };
  return {
    versions,
    fetchCounts,
    retryCounts,
    loader,
    lastReadTo: 0,
    lastResult: null,
  };
}

function snapshotSlot(slot: ProjectSlot): ProjectSnapshot {
  return {
    versions: [...slot.versions],
    fetchCounts: [...slot.fetchCounts.entries()],
    retryCounts: [...slot.retryCounts.entries()],
    lastReadTo: slot.lastReadTo,
    bundleKeys:
      slot.lastResult === null ? [] : [...slot.lastResult.bundles.keys()],
    failureKeys:
      slot.lastResult === null ? [] : [...slot.lastResult.failures.keys()],
  };
}

const packagesHost = host<
  PackageApp,
  PackageAction,
  { ok: true },
  PackageSnapshot
>({
  open() {
    return {
      projects: [makeProjectSlot(), makeProjectSlot()],
    };
  },

  async act(app, action) {
    const slot = app.projects[action.project];
    if (action.kind === "publish") {
      slot.versions.push(action.status);
      return { ok: true };
    }
    if (action.kind === "retry") {
      clearFailedPackage(slot.loader, action.version);
      slot.retryCounts.set(
        action.version,
        (slot.retryCounts.get(action.version) ?? 0) + 1,
      );
      if (slot.lastReadTo > 0) {
        slot.lastResult = await readPackages(slot.loader, slot.lastReadTo);
      }
      return { ok: true };
    }
    slot.lastReadTo = action.to;
    slot.lastResult = await readPackages(slot.loader, action.to);
    return { ok: true };
  },

  observe(app) {
    return {
      projects: [snapshotSlot(app.projects[0]), snapshotSlot(app.projects[1])],
    };
  },
});

const STATUSES: readonly VersionStatus[] = [
  "valid",
  "http_422",
  "bad_manifest",
  "transient_5xx",
];

export default test({
  id: "stakeholder-packages-cache",
  hosts: { packages: packagesHost },

  choices(w) {
    const snap = w.snapshots.packages;
    const out: Choice<PackageAction>[] = [];
    for (const project of [0, 1] as const) {
      const slot = snap.projects[project];
      if (slot.versions.length < 6) {
        for (const status of STATUSES) {
          out.push(choice({ kind: "publish", project, status }, 2));
        }
      }
      if (slot.versions.length > 0) {
        // Re-read latest version frequently (simulating repeated re-renders).
        out.push(
          choice({ kind: "read", project, to: slot.versions.length }, 5),
        );
        for (let to = 1; to <= slot.versions.length; to += 1) {
          out.push(choice({ kind: "read", project, to }, 1));
        }
      }
      // Explicit user Retry on failed versions only.
      for (const failedVersion of slot.failureKeys) {
        out.push(choice({ kind: "retry", project, version: failedVersion }, 3));
      }
    }
    return out;
  },

  act(w, action) {
    w.hosts.packages.send(action);
  },

  check(w) {
    const snap = w.snapshots.packages;
    for (const project of [0, 1] as const) {
      const slot = snap.projects[project];
      const retries = new Map(slot.retryCounts);

      // 1. Zero retry storm: every fetched version is requested once plus explicit retries only.
      for (const [version, count] of slot.fetchCounts) {
        const expectedCount = 1 + (retries.get(version) ?? 0);
        assert(
          count === expectedCount,
          "no-auto-retry-storm",
          `Project ${String(project)} v${String(version)} fetched ${String(count)} times, expected ${String(expectedCount)}`,
        );
      }

      // 2. No cross-version poisoning, strict project isolation, and transient recovery on Retry.
      if (slot.lastReadTo > 0) {
        const bundles = new Set(slot.bundleKeys);
        const failures = new Set(slot.failureKeys);
        for (let v = 1; v <= slot.lastReadTo; v += 1) {
          const status = slot.versions[v - 1];
          const retried = (retries.get(v) ?? 0) > 0;
          const shouldSucceed =
            status === "valid" || (status === "transient_5xx" && retried);
          if (shouldSucceed) {
            assert(
              bundles.has(v) && !failures.has(v),
              "valid-or-retried-transient-in-bundles",
              `Project ${String(project)} v${String(v)} (${String(status)}, retried=${String(retried)}) must be in bundles only`,
            );
          } else {
            assert(
              !bundles.has(v) && failures.has(v),
              "failed-version-isolated-in-failures",
              `Project ${String(project)} v${String(v)} (${String(status)}, retried=${String(retried)}) must be in failures only`,
            );
          }
        }
      }
    }
  },
});
