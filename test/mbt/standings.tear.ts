import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Standings } from "../../apps/server/src/projects/standings.ts";

// In the order the store keeps them, not by name. The last is in another workspace, so it must
// never show in the first's feed.
const PROJECTS = [
  { projectId: "b", tenantId: "t" },
  { projectId: "a", tenantId: "t" },
  { projectId: "c", tenantId: "other" },
];
const KINDS = ["start", "end", "ask", "answer", "seen"] as const;
/** What saves the store. A project comes to be with a question kept of it (`asks`) or nothing. */
const SAVES = [
  "asks",
  "rests",
  "archive",
  "restore",
  "rename",
  "delete",
] as const;
const TICK_MS = 50;

type Kind = (typeof KINDS | typeof SAVES)[number] | "feed" | "open" | "close";
type StandingsAction = { kind: Kind; at: number };
type Project = ReturnType<typeof fake>;

const among = (kinds: readonly Kind[], kind: Kind) => kinds.includes(kind);

/** The members of a session that Standings reads, and what the model remembers of the project. */
function fake(projectId: string, tenantId: string) {
  const record = { projectId, tenantId, title: projectId, status: "active" };
  // `kept`: the store has it. `due`: a pick-up found it without a session, so it is read by now.
  // `reads`: how often it was read since its last session.
  const life = { kept: false, due: false, reads: 0 };
  const now = {
    question: "",
    options: [],
    working: false,
    worked: false,
    changed() {},
  };
  const session = {
    project: {
      data: { artifacts: [], runs: [] },
      openQuestions: () =>
        now.question ? [{ asked: { questions: [now] } }] : [],
      history: () => [],
      working: () => now.working,
      subscribe(hear: (heard: object) => void) {
        now.changed = () => hear({});
        return () => (now.changed = () => {});
      },
    },
    planSteps: () => [],
    facts: () => ({ approvalGates: { design: false, build: false } }),
  };
  return { record, life, now, session };
}

/** What a project should read; `worked` is work since it last asked or the person last looked. */
function expected({ record, now }: Project) {
  const busy = now.working ? "working" : now.worked && "done";
  const state = now.question ? `question ${now.question}` : busy;
  const { projectId, tenantId, title } = record;
  return state ? [`${projectId} ${tenantId} ${title} ${state}`] : [];
}

/** What can happen to a project now; `feed` is the first question about its workspace. */
function possible(
  project: Project,
  { opened, asked }: { opened: Project[]; asked: string[] },
): Kind[] {
  const { record, life } = project;
  const feed: Kind[] = asked.includes(record.tenantId) ? [] : ["feed"];
  if (!life.kept) return [...feed, "asks", "rests"];
  if (record.status === "archived") return [...feed, "restore", "delete"];
  const session: Kind[] = opened.includes(project)
    ? [...KINDS, "close"]
    : ["open"];
  return [...feed, ...session, "archive", "rename", "delete"];
}

const standingsHost = host({
  // The real 50 ms timer runs on tear's clock, so a run does not wait for it.
  clock: "virtual",

  async open({ clock }) {
    const projects = PROJECTS.map((each) =>
      fake(each.projectId, each.tenantId),
    );
    // What is kept of a project nobody has open is its question.
    const standings = new Standings(
      () =>
        projects
          .filter((each) => each.life.kept)
          .map((each) => each.record) as never,
      async ({ projectId }) => {
        const read = projects.find(
          (each) => each.record.projectId === projectId,
        );
        if (read) read.life.reads++;
        const text = read?.now.question;
        return text ? { state: "question" as const, text } : undefined;
      },
    );
    // `opened` in the order the sessions opened, `asked` the workspaces someone asked about.
    const opened: Project[] = [];
    const asked: string[] = [];
    const hear = () => {
      const lines = asked.flatMap((tenantId) =>
        standings
          .of(tenantId)
          .map((is) => [is.projectId, tenantId, is.title, is.state, is.text]),
      );
      app.told = lines.map((words) => words.join(" ").trim()).join();
    };
    const app = { clock, standings, projects, opened, asked, hear, told: "" };
    // Read only when told, so a change nobody is told of leaves this behind.
    standings.subscribe(hear);
    return app;
  },

  async act(app, { kind, at }: StandingsAction) {
    const { standings, projects, opened, asked } = app;
    const project = projects[at]!;
    const { now, life, record } = project;
    if (kind === "start") now.working = true;
    if (kind === "end") now.working = false;
    if (kind === "ask" || kind === "asks") now.question = "Who can use it?";
    if (kind === "answer") now.question = "";
    if (now.question) now.worked = false;
    else if (now.working) now.worked = true;
    else if (kind === "seen") now.worked = false;
    // A look is not an event of the session: Standings has to tell of it by itself.
    if (kind === "seen") standings.seen(record.tenantId, record.projectId);
    else if (among(KINDS, kind)) now.changed();
    // The session takes over: what was read is dropped, and is read again once it has closed.
    if (kind === "open") {
      standings.opened(record as never, project.session as never);
      opened.push(project);
      life.due = false;
      life.reads = 0;
    }
    // An archive and a delete close the session first. The work a close cuts off is not done.
    if (
      opened.includes(project) &&
      among(["close", "archive", "delete"], kind)
    ) {
      standings.closed(record.projectId);
      opened.splice(opened.indexOf(project), 1);
      now.working = now.worked = false;
    }
    if (kind === "asks" || kind === "rests") life.kept = true;
    if (kind === "archive") record.status = "archived";
    if (kind === "restore") record.status = "active";
    if (kind === "rename") record.title += "'";
    // A project that comes to be later is another one.
    if (kind === "delete")
      projects[at] = fake(`${record.projectId}'`, record.tenantId);
    if (kind === "feed") asked.push(record.tenantId);
    if (among(SAVES, kind)) standings.reread();
    // The first question about a workspace and every save pick up the projects without a session.
    if (kind === "feed" || among(SAVES, kind))
      for (const each of projects)
        each.life.due ||=
          each.life.kept &&
          each.record.status === "active" &&
          asked.includes(each.record.tenantId) &&
          !opened.includes(each);
    // As the feed does: its first answer waits for the first reading, not for the timer.
    if (kind === "feed")
      await standings.pickedUp(record.tenantId).then(app.hear);
    else await app.clock?.advanceMs(TICK_MS);
    return { ok: true };
  },

  observe: ({ projects, opened, asked, told }) => {
    // Those with a session come first, then those that were read, as the store keeps them.
    const read = projects.filter(
      ({ life, record }) => life.due && record.status === "active",
    );
    const feed = (tenantId: string) =>
      [...opened, ...read].filter((each) => each.record.tenantId === tenantId);
    return {
      told,
      expected: asked.flatMap(feed).flatMap(expected).join(),
      reads: projects.map((each) => each.life.reads).join(),
      due: projects.map((each) => Number(each.life.due)).join(),
    };
  },
});

export default test({
  id: "standings",
  hosts: { standings: standingsHost },

  // More of a session's work than of what ends it.
  choices: ({ apps: { standings: app } }) =>
    app.projects.flatMap((project, at) =>
      possible(project, app).map((kind) =>
        choice<StandingsAction>({ kind, at }, among(KINDS, kind) ? 3 : 1),
      ),
    ),

  act(w, action) {
    w.hosts.standings.send(action);
  },

  check(w) {
    const { told, expected: wanted, reads, due } = w.snapshots.standings;
    // Once it is due and not before, so not when archived or in a workspace nobody asked about.
    assert(
      reads === due,
      "reads-an-unopened-project-once",
      `${reads} | ${due}`,
    );
    const ids = told.split(",").map((line) => line.split(" ")[0]);
    assert(new Set(ids).size === ids.length, "lists-no-project-twice", told);
    assert(told === wanted, "tells-where-each-stands", `${told} | ${wanted}`);
  },
});
