import { unzip } from "@corbits/zip";
import type { ReviewerInput, WorkspaceReviewer } from "./rounds.ts";
import { type } from "arktype";

// A package is the folder the presenter's agent saved; its zip holds manifest.json, which says who
// its deck is for.
const FiledPackage = type({
  manifest: type("string.json.parse").to({
    "+": "ignore",
    audience: "string > 0",
    decisionNeeded: "string > 0",
  }),
});
export type ApprovalPackageBundle = typeof FiledPackage.infer;

/** A saved package's manifest, read from its zip, or null when it is not a package. */
export async function packageFromZip(
  archive: File,
): Promise<ApprovalPackageBundle | null> {
  const entries = await unzip(new Uint8Array(await archive.arrayBuffer()));
  const text = (path: string) => {
    const entry = entries.find((each) => each.path === path);
    return entry === undefined
      ? undefined
      : new TextDecoder().decode(entry.data);
  };
  const parsed = FiledPackage({ manifest: text("manifest.json") });
  if (parsed instanceof type.errors) return null;
  return parsed;
}

function personaToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Whether a package's deck was tailored to this reviewer, by their persona or their name.
function doesBundleMatchReviewer(
  bundle: ApprovalPackageBundle,
  reviewer: { name: string; persona: string },
): boolean {
  const persona = personaToken(reviewer.persona);
  if (persona === "") return false;
  const audience = personaToken(bundle.manifest.audience);
  if (
    audience !== "" &&
    (audience === persona ||
      audience.startsWith(`${persona}_`) ||
      audience.endsWith(`_${persona}`) ||
      audience.includes(`_${persona}_`))
  )
    return true;
  const name = reviewer.name.trim().toLowerCase();
  if (name === "") return false;
  return (
    bundle.manifest.audience.trim().toLowerCase().includes(name) ||
    bundle.manifest.decisionNeeded.toLowerCase().includes(name)
  );
}

/** The package version a reviewer reads and downloads: the newest tailored to them, else the round's own. */
export function reviewerVersion(
  reviewer: { name: string; persona: string },
  roundVersion: number,
  bundlesByVersion: ReadonlyMap<number, ApprovalPackageBundle>,
): number {
  const newestFirst = [...bundlesByVersion.keys()].sort((a, b) => b - a);
  for (const version of newestFirst) {
    const candidate = bundlesByVersion.get(version);
    if (candidate !== undefined && doesBundleMatchReviewer(candidate, reviewer))
      return version;
  }
  return roundVersion;
}

export function reviewerKey(reviewer: {
  name: string;
  persona: string;
}): string {
  return `${reviewer.name.trim().toLowerCase()}\u0000${personaToken(reviewer.persona)}`;
}

const AUDIENCE_PATTERNS = [
  /^(.+?)\s*\(([^()]+)\)$/,
  /^(.+?)(?:,\s*|\s+[-–—]\s+)(.+)$/,
];

function parseAudience(audience: string): {
  name: string;
  persona: string;
  named: boolean;
} | null {
  const trimmed = audience.trim();
  if (trimmed === "") return null;
  for (const pattern of AUDIENCE_PATTERNS) {
    const match = pattern.exec(trimmed);
    const name = match?.[1]?.trim();
    const persona = match?.[2]?.trim();
    if (name && persona) return { name, persona, named: true };
  }
  return { name: trimmed, persona: trimmed, named: false };
}

export function savedAsInput(reviewer: WorkspaceReviewer): ReviewerInput {
  const input: ReviewerInput = {
    name: reviewer.name,
    persona: reviewer.persona,
  };
  if (reviewer.goal !== undefined) input.goal = reviewer.goal;
  if (reviewer.email !== undefined) input.email = reviewer.email;
  return input;
}

function matchSaved(
  bundle: ApprovalPackageBundle,
  parsed: { name: string; persona: string; named: boolean },
  saved: readonly WorkspaceReviewer[],
): WorkspaceReviewer | undefined {
  const lowerAudience = bundle.manifest.audience.trim().toLowerCase();
  const lowerName = parsed.name.toLowerCase();
  const byName = saved.find((reviewer) => {
    const savedName = reviewer.name.trim().toLowerCase();
    return (
      savedName !== "" &&
      (savedName === lowerName || lowerAudience.includes(savedName))
    );
  });
  if (byName !== undefined) return byName;
  // Avoid matching a named non-saved reviewer to a different saved reviewer who shares a persona.
  if (parsed.named) return undefined;
  return saved.find((reviewer) => doesBundleMatchReviewer(bundle, reviewer));
}

/** The reviewers the filed approval packages were made for, matched to saved reviewers where possible. */
export function packageReviewers(
  bundlesByVersion: ReadonlyMap<number, ApprovalPackageBundle>,
  saved: readonly WorkspaceReviewer[],
): ReviewerInput[] {
  const versions = [...bundlesByVersion.keys()].sort((a, b) => a - b);
  const reviewers: ReviewerInput[] = [];
  const seen = new Set<string>();
  for (const version of versions) {
    const bundle = bundlesByVersion.get(version);
    if (bundle === undefined) continue;
    const parsed = parseAudience(bundle.manifest.audience);
    if (parsed === null) continue;
    const matched = matchSaved(bundle, parsed, saved);
    let candidate: ReviewerInput = {
      name: parsed.name,
      persona: parsed.persona,
    };
    if (matched !== undefined) candidate = savedAsInput(matched);
    const key = reviewerKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    reviewers.push(candidate);
  }
  return reviewers;
}
