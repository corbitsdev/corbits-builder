import {
  needsYou,
  wanted,
  type NotificationFeed,
  type ProjectState,
} from "@corbits-builder/schemas/notifications";

/** The state each project's tab shows, by project id. */
export function tabStates(
  feed: NotificationFeed | undefined,
): ReadonlyMap<string, ProjectState> {
  if (!feed?.preferences.where.includes("builder")) return new Map();
  return new Map(
    wanted(feed).map(({ projectId, state }) => [projectId, state]),
  );
}

/** How many projects wait on the person, with or without a tab open here: the title's count. */
export function needingYou(feed: NotificationFeed | undefined): number {
  return [...tabStates(feed).values()].filter(needsYou).length;
}
