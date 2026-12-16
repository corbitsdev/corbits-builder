export type RoomSpaceDescriptor = {
  key: string;
  title: string;
  place: "page" | "box" | "modal";
  shows: string | null;
};

export type SpaceScreen = {
  key: string;
  shows: string | null;
};

/**
 * The person's last say about the screen: they opened it from the box, which holds until they put
 * it away; or they closed the one with this key, which holds until it opens again.
 */
export type SpaceChoice =
  | { kind: "none" }
  | { kind: "opened" }
  | { kind: "closed"; key: string };

export type Cover =
  | { kind: "chat" }
  | { kind: "project" }
  /**
   * The screen in the space, over the conversation, over the project view, or standing in for the
   * project view tab it shows more of, which closes with it.
   */
  | { kind: "space"; over: "chat" | "project" | "tab" };

export const NO_CHOICE: SpaceChoice = { kind: "none" };

/**
 * A screen covers the conversation unless the person closed it. Over the project view it waits for
 * Open in the box, unless it stands in for the tab the view shows, so the person never has the tab
 * on the page and the screen to open beside it.
 */
export function coverOf({
  projectOpen,
  space,
  choice,
  paneShown,
}: {
  projectOpen: boolean;
  space: SpaceScreen | null;
  choice: SpaceChoice;
  /** The project view tab on the page. */
  paneShown: string | null;
}): Cover {
  if (space !== null) {
    const standsIn =
      projectOpen && space.shows !== null && space.shows === paneShown;
    const closed = choice.kind === "closed" && choice.key === space.key;
    if (choice.kind === "opened" || ((!projectOpen || standsIn) && !closed))
      return {
        kind: "space",
        over: !projectOpen ? "chat" : standsIn ? "tab" : "project",
      };
  }
  return projectOpen ? { kind: "project" } : { kind: "chat" };
}

/**
 * Opening a tab from the sidebar: the tab the screen shows more of brings a closed screen back;
 * any other puts away a screen opened from the box, or the tab would open behind it.
 */
export function choiceOnTab(
  choice: SpaceChoice,
  space: SpaceScreen,
  tab: string,
): SpaceChoice {
  if (tab === space.shows) return choice.kind === "closed" ? NO_CHOICE : choice;
  return choice.kind === "opened" ? NO_CHOICE : choice;
}

/**
 * A full-page screen opens over the project view as it starts to wait, as if from the box,
 * unless the person is writing in the view, which it would cover, or closed this screen before.
 * Over the conversation it opens by itself already.
 */
export function choiceOnWait(
  choice: SpaceChoice,
  screen: Pick<SpaceScreen, "key">,
  { projectOpen, writing }: { projectOpen: boolean; writing: boolean },
): SpaceChoice {
  if (!projectOpen || writing) return choice;
  if (choice.kind === "closed" && choice.key === screen.key) return choice;
  return { kind: "opened" };
}

/**
 * When the person stops writing in the project view while a screen was already waiting, latch that
 * screen as not auto-opened so blurring a comment field never makes it jump over the document.
 */
export function choiceOnStopWriting(
  userChoice: { key: string | null; choice: SpaceChoice },
  side: Pick<SpaceScreen, "key"> | null,
  writing: boolean,
): { key: string | null; choice: SpaceChoice } {
  if (!writing || side === null || userChoice.key === side.key)
    return userChoice;
  return { key: side.key, choice: NO_CHOICE };
}

/** Resolves the project pane tab a plugin screen corresponds to, prioritizing active design options. */
export function screenShowsTab(
  shows: string | undefined,
  documents: readonly { id: string }[],
): string | null {
  if (shows === undefined) return null;
  if (shows === "design") {
    const option = [...documents]
      .reverse()
      .find(
        (item) =>
          item.id === "design_option" || item.id.startsWith("design_option:"),
      );
    if (option !== undefined) return option.id;
  }
  if (documents.some((item) => item.id === shows)) return shows;
  return null;
}
