import { describe, expect, test } from "bun:test";
import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import { fake, question, record } from "./standings.fixtures.ts";
import { Standings, sessionStanding } from "./standings.ts";

const QUESTION = question("Which colour?");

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

const soon = () => Bun.sleep(80);

function following() {
  const one = fake();
  const shop = record("p", "Shop");
  const standings = new Standings(
    () => [],
    () => Promise.resolve(undefined),
  );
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
    const { now, data, values } = fake();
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
    expect(sessionStanding(values(), failed)).toEqual({
      state: "question",
      text: "Which colour?",
    });
    now.questions = [];
    // A document Builder is revising does not wait on the person.
    expect(sessionStanding(values(), { status: "working" })).toEqual({
      state: "working",
    });
    expect(sessionStanding(values(), failed)).toEqual({
      state: "approval",
      text: "Build plan",
    });
    data.artifacts = [];
    expect(sessionStanding(values(), failed)).toEqual({
      state: "error",
      text: "x".repeat(200),
    });
    expect(sessionStanding(values(), { status: "idle" })).toBeUndefined();
  });

  test("a screen in front of the person is a question without words", () => {
    const { now, values } = fake();
    now.questions = [
      { id: "q", asked: { plugin: "publish", action: "ask", input: {} } },
    ];
    expect(sessionStanding(values(), { status: "question" })).toEqual({
      state: "question",
    });
  });

  test("a question too long to tell whole is not answered where it is told", () => {
    const { now, values } = fake();
    const options = [{ label: "Submit report", description: "" }];
    now.questions = [question("Send it?", options)];
    expect(
      sessionStanding(values(), { status: "question" })?.choice,
    ).toMatchObject({ questionId: "q1", promptId: "p1" });
    now.questions = [
      question(`Send it?${" The whole report.".repeat(20)}`, options),
    ];
    const long = sessionStanding(values(), { status: "question" });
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

  test("a finished reply is told without its Markdown signs", async () => {
    const { standings, now, work } = following();
    await work(true);
    now.reply = "## Ready\n\n- **Your page** is at [Shop](http://shop.test).";
    await work(false);
    expect(standings.of("t")[0]?.text).toBe("Ready Your page is at Shop.");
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
