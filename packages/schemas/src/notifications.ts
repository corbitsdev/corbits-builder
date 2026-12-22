import { type } from "arktype";

// Where a project stands for someone who is not looking at it. The first three wait on the person.
export const ProjectState = type(
  "'question' | 'approval' | 'error' | 'working' | 'done'",
);
export type ProjectState = typeof ProjectState.infer;

export const ProjectStanding = type({
  projectId: "string > 0",
  title: "string",
  state: ProjectState,
  // In a line: the question, the document, the error, or the plan step that just completed.
  "text?": "string",
  // The open question, when it is one choice, so a place can take the answer where it shows it.
  "choice?": {
    questionId: "string > 0",
    promptId: "string > 0",
    options: type({ label: "string > 0", description: "string" }).array(),
  },
});
export type ProjectStanding = typeof ProjectStanding.infer;

// What the person hears about, where, and when.
export const NotificationKind = type(
  "'decision' | 'answer' | 'failed' | 'step'",
);
export type NotificationKind = typeof NotificationKind.infer;
export const NotificationPlace = type("'builder' | 'computer' | 'browser'");
export type NotificationPlace = typeof NotificationPlace.infer;
export const NotificationPreferences = type({
  "+": "reject",
  what: NotificationKind.array(),
  where: NotificationPlace.array(),
  when: "'always' | 'away'",
});
export type NotificationPreferences = typeof NotificationPreferences.infer;

// Builder interrupts only when it waits on the person, and only when they are elsewhere. A browser
// asks for its permission from a click, so that place starts off and the person turns it on.
export const DEFAULT_NOTIFICATIONS: NotificationPreferences = {
  what: ["decision", "failed"],
  where: ["builder", "computer"],
  when: "away",
};

// Everything a place needs, sent whole each time any of it changes. `here` says whether the person
// is looking at Builder, in any of its pages.
export const NotificationFeed = type({
  projects: ProjectStanding.array(),
  preferences: NotificationPreferences,
  here: "boolean",
});
export type NotificationFeed = typeof NotificationFeed.infer;

// What a page tells the server: whether the person is looking at it, and at which project.
export const Presence = type({
  "+": "reject",
  here: "boolean",
  "projectId?": "string > 0",
});
export type Presence = typeof Presence.infer;

const KIND: Record<ProjectState, NotificationKind> = {
  question: "decision",
  approval: "decision",
  error: "failed",
  done: "answer",
  working: "step",
};

/** Whether a project in that state waits on the person. */
export function needsYou(state: ProjectState): boolean {
  return KIND[state] === "decision" || KIND[state] === "failed";
}

/** The projects whose standing the person asked to hear about. */
export function wanted(feed: NotificationFeed): ProjectStanding[] {
  return feed.projects.filter((project) =>
    feed.preferences.what.includes(KIND[project.state]),
  );
}

/** One thing to tell the person. Its id names what it is about, so the same news is the same notice. */
export type Notice = {
  id: string;
  projectId: string;
  title: string;
  body: string;
};

// The desktop app and the browser both say these, so they live with the contract.
const BODY: Record<ProjectState, (text: string) => string> = {
  // A question asked through a plugin's screen has no words of its own.
  question: (text) => text || "Has a question for you",
  approval: (text) => `Approve ${text}`,
  error: (text) => text || "Stopped on an error",
  done: () => "Done",
  working: (text) => `${text} is done`,
};

/** What a project's standing says in a line. Work under way says nothing until a step completes. */
export function said({
  state,
  text = "",
}: Pick<ProjectStanding, "state" | "text">): string | undefined {
  return state === "working" && text === "" ? undefined : BODY[state](text);
}

/** What to tell the person now: at most one notice a project. */
export function notices(feed: NotificationFeed): Notice[] {
  return wanted(feed).flatMap(({ projectId, title, state, text = "" }) => {
    const body = said({ state, text });
    return body === undefined
      ? []
      : [{ id: `${projectId}:${state}:${text}`, projectId, title, body }];
  });
}

/**
 * Somewhere notices show: the system's notifications or the browser's.
 * Given the feed (or nothing, while the place is turned off), it takes away the notices that are
 * gone, then shows those that are new, so the same feed twice changes nothing and news of a project
 * replaces its earlier news. A notice that appears while the person is here, and asked to hear only
 * when away, counts as shown: it does not pop up later.
 */
export function place<Shown>(
  show: (notice: Notice) => Shown,
  remove: (shown: Shown) => void,
): (feed: NotificationFeed | undefined) => void {
  const showing = new Map<string, { shown: Shown } | undefined>();
  return (feed) => {
    const current = feed ? notices(feed) : [];
    const ids = new Set(current.map((notice) => notice.id));
    for (const [id, was] of showing) {
      if (ids.has(id)) continue;
      showing.delete(id);
      if (was) remove(was.shown);
    }
    const quiet = feed?.here === true && feed.preferences.when === "away";
    for (const notice of current)
      if (!showing.has(notice.id))
        showing.set(notice.id, quiet ? undefined : { shown: show(notice) });
  };
}
