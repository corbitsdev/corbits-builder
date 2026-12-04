import { ApprovalPackageBundle } from "@corbits-builder/schemas/artifact";
import type {
  ReviewerInput,
  WorkspaceReviewer,
} from "@corbits-builder/schemas/approval-round";
import { type } from "arktype";

const FiledBundle = type("string.json.parse").to(ApprovalPackageBundle);

/** A filed package's content, or null when it is not a package. */
export function parseApprovalPackage(
  content: string,
): ApprovalPackageBundle | null {
  const bundle = FiledBundle(content);
  if (bundle instanceof type.errors) return null;
  return bundle;
}

function personaToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Whether a package's deck was tailored to this reviewer, by their persona or their name. */
export function doesBundleMatchReviewer(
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

function parseAudience(audience: string): {
  name: string;
  persona: string;
  named: boolean;
} | null {
  const trimmed = audience.trim();
  if (trimmed === "") return null;
  const paren = /^(.+?)\s*\(([^()]+)\)$/.exec(trimmed);
  if (paren !== null) {
    const name = paren[1]?.trim();
    const persona = paren[2]?.trim();
    if (
      name !== undefined &&
      name !== "" &&
      persona !== undefined &&
      persona !== ""
    )
      return { name, persona, named: true };
  }
  const split = /^(.+?)(?:,\s*|\s+[-–—]\s+)(.+)$/.exec(trimmed);
  if (split !== null) {
    const name = split[1]?.trim();
    const persona = split[2]?.trim();
    if (
      name !== undefined &&
      name !== "" &&
      persona !== undefined &&
      persona !== ""
    )
      return { name, persona, named: true };
  }
  return { name: trimmed, persona: trimmed, named: false };
}

function savedAsInput(reviewer: WorkspaceReviewer): ReviewerInput {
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
