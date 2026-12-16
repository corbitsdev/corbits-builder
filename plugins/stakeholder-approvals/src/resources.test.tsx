import { describe, expect, test } from "bun:test";
import { zip } from "@corbits/zip";
import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import { Suspense } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import {
  clearFailedPackage,
  PACKAGE_KIND,
  readPackages,
  usePackages,
} from "./resources.tsx";
import { PickReviewers } from "./sign-off/pick-reviewers.tsx";
import { SignOffScreen } from "./sign-off/view.tsx";

async function makePackageZip(
  manifest: Record<string, unknown>,
): Promise<File> {
  const bytes = await zip([
    { path: "manifest.json", data: JSON.stringify(manifest) },
    { path: "index.html", data: "<h1>Deck</h1>" },
  ]);
  return new File([bytes], "package.zip", { type: "application/zip" });
}

async function renderAsync(element: React.ReactElement): Promise<string> {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return new Response(stream).text();
}

function makeDocuments(
  packageZip: ProjectDocuments["packageZip"],
  version?: number,
): ProjectDocuments {
  return {
    list:
      version === undefined
        ? []
        : [
            {
              artifactId: "art-pkg",
              kind: PACKAGE_KIND,
              title: "Approval Package",
              version,
            },
          ],
    read: async () => "",
    files: async () => ({
      url: "https://example.invalid/files/1/index.html",
      download: "https://example.invalid/files/1.zip",
    }),
    packageZip,
  };
}

describe("stakeholder-approvals package loading", () => {
  test("caches each version independently by loader so repeated renders never trigger a retry storm", async () => {
    const calls = new Map<number, number>();
    const validV2 = await makePackageZip({
      audience: "Alice (CTO)",
      decisionNeeded: "Approve architecture",
    });

    const packageZip: ProjectDocuments["packageZip"] = async (version) => {
      calls.set(version, (calls.get(version) ?? 0) + 1);
      if (version === 1) throw new Error("422 invalid_approval_package");
      if (version === 2) return validV2;
      throw new Error(`unexpected version ${String(version)}`);
    };

    function Probe({ documents }: { documents: ProjectDocuments }) {
      const packages = usePackages(documents);
      return (
        <div>
          {`bundles:${[...packages.bundles.keys()].join(",")};failures:${[...packages.failures.keys()].join(",")}`}
        </div>
      );
    }

    // 1. Render v1 (422) repeatedly with fresh documents wrappers (fresh shownDocuments + open).
    for (let i = 0; i < 5; i += 1) {
      const html = await renderAsync(
        <Suspense fallback={<span>loading</span>}>
          <Probe documents={makeDocuments(packageZip, 1)} />
        </Suspense>,
      );
      expect(html).toContain("bundles:;failures:1");
    }
    expect(calls.get(1)).toBe(1);

    // 2. Publish v2: fetches ONLY v2 (never retries cached v1), and v1 failure does NOT poison v2.
    for (let i = 0; i < 5; i += 1) {
      const html = await renderAsync(
        <Suspense fallback={<span>loading</span>}>
          <Probe documents={makeDocuments(packageZip, 2)} />
        </Suspense>,
      );
      expect(html).toContain("bundles:2;failures:1");
    }
    expect(calls.get(1)).toBe(1);
    expect(calls.get(2)).toBe(1);
  });

  test("keeps invalid zips and invalid manifests version-specific and isolates separate projects", async () => {
    const validV2 = await makePackageZip({
      audience: "Bob (CFO)",
      decisionNeeded: "Approve budget",
    });
    const invalidManifestZip = await makePackageZip({
      audience: "",
    });
    const corruptZip = new File([new Uint8Array([1, 2, 3])], "corrupt.zip");

    const projectA: ProjectDocuments["packageZip"] = async (version) => {
      if (version === 1) return invalidManifestZip;
      if (version === 2) return validV2;
      return corruptZip;
    };
    const projectB: ProjectDocuments["packageZip"] = async () => validV2;

    const resultA = await readPackages(projectA, 3);
    expect([...resultA.bundles.keys()]).toEqual([2]);
    expect([...resultA.failures.keys()]).toEqual([1, 3]);

    const resultB = await readPackages(projectB, 1);
    expect([...resultB.bundles.keys()]).toEqual([1]);
    expect(resultB.failures.size).toBe(0);
  });

  test("PickReviewers exposes Skip on failed load and renders usable picker when v2 succeeds after v1 failed", async () => {
    const validV2 = await makePackageZip({
      audience: "Alice (CTO)",
      decisionNeeded: "Approve architecture",
    });
    const packageZip: ProjectDocuments["packageZip"] = async (version) => {
      if (version === 1) throw new Error("422 invalid_approval_package");
      if (version === 2) return validV2;
      throw new Error("422 invalid_approval_package");
    };

    // Failed v1: shows fault, explicit Retry button, AND Skip escape hatch.
    const failedHtml = await renderAsync(
      <Suspense fallback={<span>loading</span>}>
        <PickReviewers
          documents={makeDocuments(packageZip, 1)}
          saved={[]}
          named={[]}
          onSubmit={async () => {}}
          submitting={false}
          fault={undefined}
        />
      </Suspense>,
    );
    expect(failedHtml).toContain("The slides could not be read.");
    expect(failedHtml).toContain(">Retry</button>");
    expect(failedHtml).toContain(">Skip</button>");

    // Valid v2 after failed v1: renders reviewer choices and Continue to approval (not error card).
    const recoveredHtml = await renderAsync(
      <Suspense fallback={<span>loading</span>}>
        <PickReviewers
          documents={makeDocuments(packageZip, 2)}
          saved={[]}
          named={[]}
          onSubmit={async () => {}}
          submitting={false}
          fault={undefined}
        />
      </Suspense>,
    );
    expect(recoveredHtml).toContain("Alice");
    expect(recoveredHtml).toContain("Continue to approval");
    expect(recoveredHtml).not.toContain("The slides could not be read.");

    // Failed v3 after valid v2: refuses to start against invalid latest version, exposes Skip.
    const latestFailedHtml = await renderAsync(
      <Suspense fallback={<span>loading</span>}>
        <PickReviewers
          documents={makeDocuments(packageZip, 3)}
          saved={[]}
          named={[]}
          onSubmit={async () => {}}
          submitting={false}
          fault={undefined}
        />
      </Suspense>,
    );
    expect(latestFailedHtml).toContain("The slides could not be read.");
    expect(latestFailedHtml).toContain(">Skip</button>");
  });

  test("clearFailedPackage lets explicit Retry recover transient failures without re-fetching healthy versions", async () => {
    const validV1 = await makePackageZip({
      audience: "Alice (CTO)",
      decisionNeeded: "Approve architecture",
    });
    const validV2 = await makePackageZip({
      audience: "Bob (CFO)",
      decisionNeeded: "Approve budget",
    });
    const calls = new Map<number, number>();
    let failV2 = true;
    const packageZip: ProjectDocuments["packageZip"] = async (version) => {
      calls.set(version, (calls.get(version) ?? 0) + 1);
      if (version === 1) return validV1;
      if (version === 2) {
        if (failV2) throw new Error("503 service_unavailable");
        return validV2;
      }
      throw new Error(`unexpected version ${String(version)}`);
    };

    const first = await readPackages(packageZip, 2);
    expect([...first.bundles.keys()]).toEqual([1]);
    expect([...first.failures.keys()]).toEqual([2]);
    expect(calls.get(1)).toBe(1);
    expect(calls.get(2)).toBe(1);

    // Calling clearFailedPackage on a healthy version is a no-op.
    clearFailedPackage(packageZip, 1);
    const stillCached = await readPackages(packageZip, 2);
    expect([...stillCached.failures.keys()]).toEqual([2]);
    expect(calls.get(1)).toBe(1);
    expect(calls.get(2)).toBe(1);

    // Explicit Retry clears only the failed version; healthy v1 stays cached.
    failV2 = false;
    clearFailedPackage(packageZip, 2);
    const recovered = await readPackages(packageZip, 2);
    expect([...recovered.bundles.keys()]).toEqual([1, 2]);
    expect(recovered.failures.size).toBe(0);
    expect(calls.get(1)).toBe(1);
    expect(calls.get(2)).toBe(2);
  });

  test("SignOffScreen loading fallback exposes Skip while package fetch is pending", () => {
    const pendingZip: ProjectDocuments["packageZip"] = () =>
      new Promise<File>(() => {});
    const html = renderToStaticMarkup(
      <SignOffScreen
        prepared={{
          input: {},
          data: {
            reviewers: undefined,
            rounds: [],
            workspaceReviewers: [],
          },
          project: {},
          resources: { documents: makeDocuments(pendingZip, 1) },
        }}
        draft={{}}
        setDraft={() => {}}
        submit={async () => true}
        submitting={false}
        fault={undefined}
        answer={undefined}
      />,
    );
    expect(html).toContain("Reading reviewers");
    expect(html).toContain(">Skip</button>");
  });

  test("PickReviewers renders centered stage shell, empty helper, and inline add-reviewer form", async () => {
    const emptyZip: ProjectDocuments["packageZip"] = async () => {
      throw new Error("should not fetch when no package exists");
    };
    const html = await renderAsync(
      <Suspense fallback={<span>loading</span>}>
        <PickReviewers
          documents={makeDocuments(emptyZip)}
          saved={[]}
          named={[]}
          onSubmit={async () => {}}
          submitting={false}
          fault={undefined}
        />
      </Suspense>,
    );
    expect(html).toContain('data-slot="stakeholder-stage"');
    expect(html).toContain('data-slot="add-reviewer-form"');
    expect(html).toContain(
      "No saved reviewers yet. Add a reviewer below, or skip approval.",
    );
    expect(html).toContain('name="reviewer-name"');
    expect(html).toContain('name="reviewer-persona"');
    expect(html).toContain('name="reviewer-email"');
    expect(html).toContain("Add reviewer");
    expect(html).toContain(">Skip</button>");
  });
});
