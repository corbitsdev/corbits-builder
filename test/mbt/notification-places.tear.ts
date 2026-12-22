import { assert, choice, g, generated, host, test } from "@anomaly/tear/mbt";
import {
  trayCount,
  trayMenu,
  trayTitle,
} from "../../apps/desktop/src/tray-menu.ts";
import { needingYou, tabStates } from "../../apps/web/src/lib/tab-states.ts";
import {
  DEFAULT_NOTIFICATIONS,
  needsYou,
  notices,
  place,
  wanted,
  type NotificationFeed,
  type ProjectStanding,
} from "../../packages/schemas/src/notifications.ts";

const STATES = ["question", "approval", "error", "working", "done"] as const;
const PREFERENCES: NotificationFeed["preferences"][] = [
  DEFAULT_NOTIFICATIONS,
  { ...DEFAULT_NOTIFICATIONS, where: [] },
  { what: ["answer", "step"], where: ["computer"], when: "away" },
  {
    what: ["decision", "answer", "failed", "step"],
    where: ["builder", "computer"],
    when: "always",
  },
];

type Action =
  | ({ kind: "stand" } & Required<Omit<ProjectStanding, "choice">>)
  | { kind: "clear"; projectId: string }
  | { kind: "prefer"; preferences: NotificationFeed["preferences"] }
  | { kind: "here" | "switch" };

const idle = () => {};
const actions = {
  openProject: idle,
  newProject: idle,
  openSettings: idle,
  quit: idle,
};

const places = host({
  open() {
    // What a screen place shows: the browser and the system notification are both this.
    const showing = new Map<object, string>();
    const app = {
      feed: {
        projects: [],
        preferences: DEFAULT_NOTIFICATIONS,
        here: false,
      } as NotificationFeed,
      on: true,
      screen: place(
        "computer",
        ({ id }) => {
          const shown = {};
          showing.set(shown, id);
          return shown;
        },
        (shown) => void showing.delete(shown),
      ),
      showing,
      // The notices there are now, and whether each appeared when it could be shown.
      heard: new Map<string, boolean>(),
    };
    return app;
  },

  act(app, action: Action) {
    const { feed, heard } = app;
    if (action.kind === "stand" || action.kind === "clear")
      feed.projects = feed.projects
        .filter(({ projectId }) => projectId !== action.projectId)
        .concat(action.kind === "stand" ? action : []);
    if (action.kind === "prefer") feed.preferences = action.preferences;
    if (action.kind === "here") feed.here = !feed.here;
    if (action.kind === "switch") app.on = !app.on;
    // Twice, as the same feed again must change nothing.
    for (const given of Array(2).fill(app.on ? feed : undefined))
      app.screen(given);
    const on = app.on && feed.preferences.where.includes("computer");
    const ids = on ? notices(feed).map(({ id }) => id) : [];
    const aloud = !feed.here || feed.preferences.when === "always";
    app.heard = new Map(ids.map((id) => [id, heard.get(id) ?? aloud]));
    return { ok: true };
  },

  observe: ({ feed, showing, heard }) => ({
    feed: structuredClone(feed),
    menu: trayMenu(feed, false, actions).flatMap(({ id }) => id ?? []),
    title: trayTitle(trayCount(feed)),
    tabs: [...tabStates(feed)],
    needing: needingYou(feed),
    showing: [...showing.values()],
    expected: [...heard.keys()].filter((id) => heard.get(id)),
  }),
});

const same = (a: readonly unknown[], b: readonly unknown[]) =>
  a.map(String).sort().join() === b.map(String).sort().join();

export default test({
  id: "notification-places",
  hosts: { places },

  choices: () => [
    generated<Action>(
      "stand",
      g.object({
        kind: "stand" as const,
        projectId: g.element(["a", "b", "c"]),
        title: g.element(["App"]),
        state: g.element(STATES),
        text: g.element(["", "Design"]),
      }),
      8,
    ),
    ...PREFERENCES.map((preferences) =>
      choice<Action>({ kind: "prefer", preferences }, 1),
    ),
    ...["a", "b", "c"].map((projectId) =>
      choice<Action>({ kind: "clear", projectId }, 1),
    ),
    choice<Action>({ kind: "here" }, 3),
    choice<Action>({ kind: "switch" }, 1),
  ],

  act(w, action) {
    w.hosts.places.send(action);
  },

  check(w) {
    const now = w.snapshots.places;
    const { projects, preferences } = now.feed;
    const heard = wanted(now.feed);
    const waiting = heard.filter(({ state }) => needsYou(state)).length;
    const onTabs = preferences.where.includes("builder");
    const tabs = heard.map(({ projectId, state }) => [projectId, state]);
    const ids = projects.map(({ projectId }) => projectId);
    assert(same(now.menu, ids), "tray-lists-every-project");
    const counted = Number(/\d+/.exec(now.title)?.[0] ?? 0);
    assert(counted === waiting, "tray-counts-waiting");
    assert(same(now.tabs, onTabs ? tabs : []), "tabs-show-the-wanted");
    assert(now.needing === (onTabs ? waiting : 0), "page-counts-its-tabs");
    // A list, not a set: a notice shown twice fails too.
    assert(same(now.showing, now.expected), "screen-shows-the-notices");
  },
});
