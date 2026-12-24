import { type } from "arktype";
import { UNNAMED_PROJECT } from "./project.ts";

export const WaitingState = type("'question' | 'approval' | 'error'");
export type WaitingState = typeof WaitingState.infer;
// Where a project stands for someone who is not looking at it.
export const ProjectState = WaitingState.or("'working' | 'done'");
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

const NOTIFICATION_KINDS = ["decision", "answer", "failed", "step"] as const;
export const NotificationKind = type.enumerated(...NOTIFICATION_KINDS);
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

// Builder interrupts only when the person is elsewhere. A browser asks for its permission from a
// click, so that place starts off and the person turns it on.
export const DEFAULT_NOTIFICATIONS: NotificationPreferences = {
  what: [...NOTIFICATION_KINDS],
  where: ["builder", "computer"],
  when: "away",
};

export function notifyAbout(
  place: NotificationPlace,
  kinds: NotificationKind[],
  preferences: NotificationPreferences,
): NotificationPreferences {
  const others = preferences.where.filter((name) => name !== place);
  if (kinds.length === 0) return { ...preferences, where: others };
  return { ...preferences, what: kinds, where: [...others, place] };
}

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

/**
 * Whatever is told the feed, and nothing once the person has signed out, and shows it its own way:
 * a place for notices, or the tray.
 */
export type Target = (feed: NotificationFeed | undefined) => void;

/** One thing to tell the person. Its id names what it is about, so the same news is the same notice. */
type Notice = {
  id: string;
  projectId: string;
  title: string;
  body: string;
};

const KIND: Record<ProjectState, NotificationKind> = {
  question: "decision",
  approval: "decision",
  error: "failed",
  done: "answer",
  working: "step",
};

const BODY: Record<ProjectState, (text: string) => string> = {
  // A question asked through a plugin's screen has no words of its own.
  question: (text) => text || "Has a question for you",
  approval: (text) => `Approve ${text}`,
  error: (text) => text || "Stopped on an error",
  done: (text) => text || "Done",
  working: (text) => `${text} is done`,
};

const SECTIONS: readonly [
  label: string,
  holds: (state: ProjectState) => boolean,
][] = [
  ["Needs you", needsYou],
  ["Working", (state) => state === "working"],
  ["Done", (state) => state === "done"],
];

/** Whether a project in that state waits on the person. */
export function needsYou(state: ProjectState): state is WaitingState {
  return WaitingState.allows(state);
}

/** The feed as that place shows it: nothing when the person turned the place off. */
export function feedFor(
  feed: NotificationFeed | undefined,
  name: NotificationPlace,
): NotificationFeed | undefined {
  return feed?.preferences.where.includes(name) ? feed : undefined;
}

/** The projects whose standing the person asked to hear about. */
export function wanted(feed: NotificationFeed | undefined): ProjectStanding[] {
  if (feed === undefined) return [];
  return feed.projects.filter((project) =>
    feed.preferences.what.includes(KIND[project.state]),
  );
}

/** How many projects wait on the person, of those they asked to hear about. */
export function waiting(feed: NotificationFeed | undefined): number {
  return wanted(feed).filter(({ state }) => needsYou(state)).length;
}

/** What a project's standing says in a line. Work under way says nothing until a step completes. */
function said({
  state,
  text = "",
}: Pick<ProjectStanding, "state" | "text">): string | undefined {
  return state === "working" && text === "" ? undefined : BODY[state](text);
}

/**
 * The projects under where they stand, as a list of them shows: the tray's menu, or any other.
 * Each has what it says in a line, and a section with no project is left out.
 */
export function sections(projects: readonly ProjectStanding[] = []): {
  label: string;
  rows: (ProjectStanding & { line: string | undefined })[];
}[] {
  return SECTIONS.flatMap(([label, holds]) => {
    const rows = projects
      .filter(({ state }) => holds(state))
      .map((project) => ({
        ...project,
        // Its heading says Done already.
        line: project.state === "done" ? undefined : said(project),
      }));
    return rows.length === 0 ? [] : [{ label, rows }];
  });
}

/** What to tell the person now: at most one notice a project. */
export function notices(feed: NotificationFeed | undefined): Notice[] {
  return wanted(feed).flatMap(({ projectId, title, state, text = "" }) => {
    const body = said({ state, text });
    return body === undefined
      ? []
      : [
          {
            id: `${projectId}:${state}:${text}`,
            projectId,
            title: title === UNNAMED_PROJECT ? "Builder" : title,
            body,
          },
        ];
  });
}

/**
 * Somewhere notices show: the system's notifications or the browser's.
 * Given the feed (or nothing, once signed out), it takes away the notices that are gone, then shows
 * those that are new, so the same feed twice changes nothing and news of a project replaces its
 * earlier news. A place the person turned off shows nothing and takes away what it showed. A notice
 * that appears while the person is here, and asked to hear only when away, counts as shown: it does
 * not pop up later. `show` may return what takes its notice away again, and `looking` is the place's
 * own knowledge that the person is here.
 */
export function place(
  name: NotificationPlace,
  show: (notice: Notice) => (() => void) | void,
  looking: () => boolean = () => false,
): Target {
  // A notice that never popped up is kept too, with nothing to take away.
  const showing = new Map<string, (() => void) | void>();
  return (feed) => {
    const current = notices(feedFor(feed, name));
    const ids = new Set(current.map((notice) => notice.id));
    for (const [id, remove] of showing) {
      if (ids.has(id)) continue;
      showing.delete(id);
      remove?.();
    }
    // The server may not have heard yet that the person is looking.
    const quiet = feed?.preferences.when === "away" && (feed.here || looking());
    for (const notice of current)
      if (!showing.has(notice.id))
        showing.set(notice.id, quiet ? undefined : show(notice));
  };
}
