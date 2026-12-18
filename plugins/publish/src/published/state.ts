import { parsed, type ProjectRead } from "@corbits-builder/plugin";
import {
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PublishHolding,
  PublishKeep,
  PublishRelease,
} from "@corbits-builder/publish-contract";

/**
 * Status of an app that a target put on a temporary account at place. passed: the deadline went
 * by, and the records cannot tell whether the person kept the app or it was removed. The server
 * omits private values from read-only callers so only authorized callers receive link.
 */
export type PublishKeepNotice = { link?: string; place: string } & (
  | { passed: false; minutesLeft: number }
  | { passed: true }
);

/** Where the app is published, the keep link and what a target holds, each while it is recorded. */
export type Publishing = {
  release: { url: string; at: string } | null;
  keep: PublishKeepNotice | null;
  holding: PublishHolding | null;
};

function keepOf(project: ProjectRead) {
  return parsed(PublishKeep(project.value(PUBLISH_KEEP)));
}

/** What the tab shows; undefined while nothing is published, held or waiting to be kept. */
export function publishState(project: ProjectRead): Publishing | undefined {
  const release = parsed(PublishRelease(project.value(PUBLISH_RELEASE)));
  const holding = parsed(PublishHolding(project.value(PUBLISH_HOLDING)));
  const keep = keepOf(project);
  if (release === undefined && holding === undefined && keep === undefined)
    return undefined;
  return {
    release:
      release === undefined ? null : { url: release.url, at: release.at },
    keep: keep === undefined ? null : keepNotice(keep, project.now),
    holding: holding ?? null,
  };
}

/** When the keep link's minutes left next tick down, or undefined when no link is ticking. */
export function changesAt(project: ProjectRead): number | undefined {
  const keep = keepOf(project);
  if (keep === undefined) return undefined;
  const left = Date.parse(keep.until) - project.now;
  return left > 0 ? project.now + (left % 60_000) + 1 : undefined;
}

function keepNotice(keep: PublishKeep, now: number): PublishKeepNotice {
  const { link, place } = keep;
  const left = Date.parse(keep.until) - now;
  if (left <= 0) return { place, passed: true };
  return { link, place, passed: false, minutesLeft: Math.floor(left / 60_000) };
}
