import { describe, expect, test } from "bun:test";
import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import type { ProjectRecord } from "../db/store.ts";
import type { Heard, ProjectData, Question } from "./project-types.ts";
import { Standings, sessionStanding } from "./standings.ts";

const QUESTION: Question = {
  id: "q1",
  asked: {
    questions: [
      {
        id: "p1",
        question: "Which colour?",
        header: "Colour",
        options: [],
        multiple: false,
        custom: true,
      },
    ],
  },
};

const step = (
  id: string,
  state: "done" | "skipped" | "needs_you",
): PlanViewStep => ({
  id,
  title: `Step ${id}`,
  plugin: "product",
  action: "write",
  input: {},
  askFirst: false,
  state,
  finished: state !== "needs_you",
  kind: "director",
});

const WAITS: PlanViewStep = {
  ...step("build", "needs_you"),
  approval: { of: ["build_plan"], when: "required" },
};

const record = (
  projectId: string,
  title = projectId,
  tenantId = "t",
): ProjectRecord => ({
  projectId,
  tenantId,
  title,
  status: "active",
  shippedAt: null,
  profile: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

/** The members of a session that Standings reads. */
function fake() {
  const listeners = new Set<(heard: Heard) => void>();
  const data: ProjectData = {
    plan: null,
    artifacts: [],
    values: {},
    following: [],
    runs: [],
    rules: [],
  };
  const now = {
    questions: [] as Question[],
    steps: [] as PlanViewStep[],
    working: false,
    stops: 0,
  };
  const session = {
    project: {
      data,
      openQuestions: () => now.questions,
      history: () => [],
      working: () => now.working,
      subscribe: (listener: (heard: Heard) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    planSteps: () => now.steps,
    get stopEpoch() {
      return now.stops;
    },
    isStopping: false,
    facts: () => ({ approvalGates: { design: false, build: false } }),
  };
  const hear = (type: "records.changed" | "message.delta") => {
    for (const listener of listeners)
      listener({
        run: type === "message.delta" ? { type, delta: {} } : { type },
      });
  };
  return { now, data, session, hear };
}

const soon = () => Bun.sleep(80);

function following() {
  const one = fake();
  const shop = record("p", "Shop");
  const standings = new Standings();
  let told = 0;
  standings.subscribe(() => told++);
  standings.opened(shop, one.session as never);
  const work = async (working: boolean) => {
    one.now.working = working;
    one.hear("records.changed");
    await soon();
  };
  const states = () => standings.of("t").map(({ state }) => state);
  return { ...one, shop, standings, work, states, told: () => told };
}

describe("where a session stands", () => {
  test("a question comes first, then work, an approval and an error", () => {
    const { now, data, session } = fake();
    now.questions = [QUESTION];
    now.steps = [step("a", "done"), step("b", "skipped"), WAITS];
    data.artifacts = [
      {
        artifactId: "a1",
        kind: "build_plan",
        title: "Build plan",
        versions: [{ version: 1, sha256: "x", filedAt: "2026-01-01" }],
      },
    ];
    const failed = { status: "error", error: "x".repeat(300) } as const;
    expect(sessionStanding(session, failed)).toEqual({
      state: "question",
      text: "Which colour?",
    });
    now.questions = [];
    // A document Builder is revising does not wait on the person.
    expect(sessionStanding(session, { status: "working" })).toEqual({
      state: "working",
    });
    expect(sessionStanding(session, failed)).toEqual({
      state: "approval",
      text: "Build plan",
    });
    data.artifacts = [];
    expect(sessionStanding(session, failed)).toEqual({
      state: "error",
      text: "x".repeat(200),
    });
    expect(sessionStanding(session, { status: "idle" })).toBeUndefined();
  });

  test("a screen in front of the person is a question without words", () => {
    const { now, session } = fake();
    now.questions = [
      { id: "q", asked: { plugin: "publish", action: "ask", input: {} } },
    ];
    expect(sessionStanding(session, { status: "question" })).toEqual({
      state: "question",
    });
  });

  test("a question too long to tell whole is not answered where it is told", () => {
    const { now, session } = fake();
    const ask = (question: string): Question => ({
      id: "q",
      asked: {
        questions: [
          {
            id: "send",
            header: "Send",
            question,
            options: [{ label: "Submit report", description: "" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    now.questions = [ask("Send it?")];
    expect(
      sessionStanding(session, { status: "question" })?.choice,
    ).toMatchObject({ questionId: "q", promptId: "send" });
    now.questions = [ask(`Send it?${" The whole report.".repeat(20)}`)];
    const long = sessionStanding(session, { status: "question" });
    expect(long?.text).toHaveLength(200);
    expect(long?.choice).toBeUndefined();
  });
});

describe("the standings", () => {
  test("work that ends is done until the person looks or it works again", async () => {
    const { standings, work, states } = following();
    await soon();
    expect(states()).toEqual([]);
    await work(true);
    expect(states()).toEqual(["working"]);
    await work(false);
    expect(states()).toEqual(["done"]);
    await work(true);
    expect(states()).toEqual(["working"]);
    await work(false);
    standings.seen("other", "p");
    await soon();
    expect(states()).toEqual(["done"]);
    expect(standings.of("t")).toEqual([
      { projectId: "p", title: "Shop", state: "done" },
    ]);
    standings.seen("t", "p");
    await soon();
    expect(states()).toEqual([]);
  });

  test("work the person stopped is not done", async () => {
    const { now, work, states } = following();
    await work(true);
    now.stops += 1;
    await work(false);
    expect(states()).toEqual([]);
    await work(true);
    await work(false);
    expect(states()).toEqual(["done"]);
  });

  test("a step that completes while the work goes on is the news, once", async () => {
    const { standings, now, work } = following();
    now.steps = [step("a", "done"), step("b", "needs_you")];
    await work(false);
    await work(true);
    // Done before the work started: not news.
    expect(standings.of("t")).toEqual([
      { projectId: "p", title: "Shop", state: "working" },
    ]);
    now.steps = [step("a", "done"), step("b", "done")];
    await work(true);
    expect(standings.of("t")[0]?.text).toBe("Step b");
    await work(false);
    await work(true);
    expect(standings.of("t")[0]?.text).toBeUndefined();
  });

  test("a streamed chunk tells nobody; a rename and a close do", async () => {
    const { shop, standings, hear, told } = following();
    await soon();
    const before = told();
    hear("message.delta");
    await soon();
    expect(told()).toBe(before);
    shop.title = "Store";
    standings.reread();
    await soon();
    expect(told()).toBe(before + 1);
    standings.closed("p");
    await soon();
    expect(told()).toBe(before + 2);
  });
});

describe("projects nobody opened", () => {
  /** Two projects that ask, one that is idle and one of another workspace. */
  function unopened() {
    const records = [
      record("asks"),
      record("idle"),
      record("waits"),
      record("theirs", "theirs", "other"),
    ];
    const reads: string[] = [];
    const standings = new Standings(
      () => records,
      ({ projectId }) => {
        reads.push(projectId);
        return Promise.resolve(
          projectId === "idle" ? undefined : { state: "question" as const },
        );
      },
    );
    const listed = () => standings.of("t").map(({ title }) => title);
    return { records, reads, standings, listed };
  }

  test("are read once, when their workspace is first asked about", async () => {
    const { reads, standings, listed } = unopened();
    await soon();
    expect(reads).toEqual([]);
    expect(listed()).toEqual([]);
    await soon();
    expect(listed()).toEqual(["asks", "waits"]);
    standings.reread();
    await soon();
    expect(listed()).toEqual(["asks", "waits"]);
    expect(reads).toEqual(["asks", "idle", "waits"]);
  });

  test("are listed when their first reading settles, also after a read that fails", async () => {
    const standings = new Standings(
      () => [record("fails"), record("asks")],
      ({ projectId }) =>
        projectId === "fails"
          ? Promise.reject(new Error("no log"))
          : Promise.resolve({ state: "question" as const }),
    );
    await standings.pickedUp("t");
    expect(standings.of("t").map(({ title }) => title)).toEqual(["asks"]);
  });

  test("follow a rename, an archive, a restore and a delete without another read", async () => {
    const { records, reads, standings, listed } = unopened();
    const [asks, , waits] = records;
    if (!asks || !waits) throw new Error("no records");
    waits.status = "archived";
    listed();
    await soon();
    expect(listed()).toEqual(["asks"]);
    asks.title = "renamed";
    waits.status = "active";
    standings.reread();
    await soon();
    expect(listed()).toEqual(["renamed", "waits"]);
    asks.status = "archived";
    records.splice(records.indexOf(waits), 1);
    standings.reread();
    await soon();
    expect(listed()).toEqual([]);
    asks.status = "active";
    standings.reread();
    await soon();
    expect(listed()).toEqual(["renamed"]);
    expect(reads).toEqual(["asks", "idle", "waits"]);
  });

  test("are listed once when a session opens, and read again after it closes", async () => {
    const { records, reads, standings, listed } = unopened();
    const [asks] = records;
    if (!asks) throw new Error("no records");
    listed();
    await soon();
    const { session, now } = fake();
    now.questions = [QUESTION];
    standings.opened(asks, session as never);
    await soon();
    expect(standings.of("t").map(({ projectId }) => projectId)).toEqual([
      "asks",
      "waits",
    ]);
    expect(standings.of("t")[0]?.text).toBe("Which colour?");
    standings.closed("asks");
    standings.reread();
    await soon();
    expect(listed()).toEqual(["asks", "waits"]);
    expect(reads).toEqual(["asks", "idle", "waits", "asks"]);
  });
});
