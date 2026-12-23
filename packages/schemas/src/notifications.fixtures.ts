import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
  type ProjectStanding,
} from "./notifications.ts";

export const standing = (
  projectId: string,
  state: ProjectStanding["state"],
  text?: string,
): ProjectStanding => ({
  projectId,
  title: projectId,
  state,
  ...(text === undefined ? {} : { text }),
});

export const feed = (
  projects: ProjectStanding[],
  rest: Partial<NotificationFeed["preferences"]> & { here?: boolean } = {},
): NotificationFeed => {
  const { here = false, ...preferences } = rest;
  return {
    projects,
    preferences: { ...DEFAULT_NOTIFICATIONS, ...preferences },
    here,
  };
};
