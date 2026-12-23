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

// When a place sends the person a notification: when a project waits on them, also when one is
// done, or never.
export const NotificationChoice = type("'needed' | 'finished' | 'never'");
export type NotificationChoice = typeof NotificationChoice.infer;
export const NotificationPreferences = type({
  "+": "reject",
  computer: NotificationChoice,
  browser: NotificationChoice,
});
export type NotificationPreferences = typeof NotificationPreferences.infer;
/** Where a notification can show: the desktop app sends the computer's, a page the browser's. */
export type NotificationPlace = keyof NotificationPreferences;

// Builder interrupts only when it waits on the person. A browser asks for its permission from a
// click, so that place starts off and the person turns it on.
export const DEFAULT_NOTIFICATIONS: NotificationPreferences = {
  computer: "needed",
  browser: "never",
};

// Before there was one choice, each event and each place had a switch of its own.
export const SwitchedNotifications = type({
  what: type("'decision' | 'answer' | 'failed' | 'step'").array(),
  where: type("'builder' | 'computer' | 'browser'").array(),
}).pipe(({ what, where }): NotificationPreferences => {
  let choice: NotificationChoice = "never";
  if (what.includes("answer")) choice = "finished";
  else if (what.includes("decision") || what.includes("failed"))
    choice = "needed";
  return {
    computer: where.includes("computer") ? choice : "never",
    browser: where.includes("browser") ? choice : "never",
  };
});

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

/** The states that wait on the person. */
export type WaitingState = Extract<
  ProjectState,
  "question" | "approval" | "error"
>;
const WAITING: readonly ProjectState[] = [
  "question",
  "approval",
  "error",
] satisfies WaitingState[];

/** The states each choice sends a notification of. */
const SENT: Record<NotificationChoice, readonly ProjectState[]> = {
  needed: WAITING,
  finished: [...WAITING, "done"],
  never: [],
};

const BODY: Record<ProjectState, (text: string) => string> = {
  // A question asked through a plugin's screen has no words of its own.
  question: (text) => text || "Has a question for you",
  approval: (text) => `Approve ${text}`,
  error: (text) => text || "Stopped on an error",
  done: () => "Done",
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
  return WAITING.includes(state);
}

/** How many projects wait on the person. */
export function waiting(feed: NotificationFeed | undefined): number {
  return feed?.projects.filter(({ state }) => needsYou(state)).length ?? 0;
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
      .map((project) => {
        const { state, text = "" } = project;
        // Under "Done" the line would say Done again, and work under way says nothing until a step
        // completes.
        const silent = state === "done" || (state === "working" && text === "");
        return { ...project, line: silent ? undefined : BODY[state](text) };
      });
    return rows.length === 0 ? [] : [{ label, rows }];
  });
}

/** What that place tells the person now: at most one notice a project. */
function notices(feed: NotificationFeed, name: NotificationPlace): Notice[] {
  const sent = SENT[feed.preferences[name]];
  return feed.projects
    .filter(({ state }) => sent.includes(state))
    .map(({ projectId, title, state, text = "" }) => ({
      id: `${projectId}:${state}:${text}`,
      projectId,
      title,
      body: BODY[state](text),
    }));
}

/**
 * Somewhere notices show: the system's notifications or the browser's.
 * Given the feed (or nothing, once signed out), it takes away the notices that are gone, then shows
 * those that are new, so the same feed twice changes nothing and news of a project replaces its
 * earlier news. A place the person turned off shows nothing and takes away what it showed. A notice
 * that appears while the person is here counts as shown: it does not pop up later. `show` may
 * return what takes its notice away again, and `looking` is the place's own knowledge that the
 * person is here.
 */
export function place(
  name: NotificationPlace,
  show: (notice: Notice) => (() => void) | void,
  looking: () => boolean = () => false,
): Target {
  // A notice that never popped up is kept too, with nothing to take away.
  const showing = new Map<string, (() => void) | void>();
  return (feed) => {
    const current = feed ? notices(feed, name) : [];
    const ids = new Set(current.map((notice) => notice.id));
    for (const [id, remove] of showing) {
      if (ids.has(id)) continue;
      showing.delete(id);
      remove?.();
    }
    // The server may not have heard yet that the person is looking.
    const quiet = feed?.here === true || looking();
    for (const notice of current)
      if (!showing.has(notice.id))
        showing.set(notice.id, quiet ? undefined : show(notice));
  };
}
