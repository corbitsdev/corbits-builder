import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { LIVE_TAB } from "../tab-follow.ts";
import {
  building,
  coordinatorPlan,
  filed,
  newProject,
  planGroup,
  planning,
  planStep,
} from "./project-outline.fixtures.ts";
import {
  fileRows,
  outlineApp,
  outlinePlan,
  outlineStep,
  projectOutline,
} from "./project-outline.ts";

describe("a step's row", () => {
  test("reads the server's state as the sidebar marks it", () => {
    const state = (server: Parameters<typeof planStep>[1]) =>
      outlineStep(planStep("step", server)).state;
    expect(state("done")).toBe("done");
    expect(state("running")).toBe("running");
    expect(state("needs_you")).toBe("needs_you");
    expect(state("failed")).toBe("failed");
    expect(state("waiting")).toBe("to_do");
    expect(state("not_started")).toBe("to_do");
    expect(state("skipped")).toBe("declined");
    expect(state("cancelled")).toBe("declined");
  });

  test("a declined step reads declined whatever the server worked out", () => {
    const step = planStep("research", "not_started", {
      optional: true,
      declined: { by: "person", at: "2026-11-20T10:00:00Z" },
    });
    expect(outlineStep(step)).toMatchObject({
      state: "declined",
      declined: true,
      askFirst: null,
    });
  });

  test("ask me first can change only before the step starts", () => {
    const askFirst = (state: Parameters<typeof planStep>[1]) =>
      outlineStep(planStep("step", state, { askFirst: true })).askFirst;
    expect(askFirst("not_started")).toBe(true);
    expect(askFirst("waiting")).toBe(true);
    expect(askFirst("needs_you")).toBe(true);
    expect(askFirst("running")).toBeNull();
    expect(askFirst("done")).toBeNull();
    expect(askFirst("failed")).toBeNull();
    const cancelled = planStep("step", "not_started", {
      cancelled: { by: "coordinator", at: "2026-11-20T10:00:00Z" },
    });
    expect(outlineStep(cancelled).askFirst).toBeNull();
  });

  test("only an optional step that has not run or finished can be declined", () => {
    const declined = (
      state: Parameters<typeof planStep>[1],
      optional: boolean,
    ) => outlineStep(planStep("step", state, { optional })).declined;
    expect(declined("not_started", true)).toBe(false);
    expect(declined("failed", true)).toBe(false);
    expect(declined("running", true)).toBeNull();
    expect(declined("done", true)).toBeNull();
    expect(declined("not_started", false)).toBeNull();
    const mark = { by: "person", at: "2026-11-20T10:00:00Z" };
    const cancelled = planStep("step", "cancelled", {
      optional: true,
      cancelled: mark,
    });
    expect(outlineStep(cancelled).declined).toBeNull();
    cancelled.declined = mark;
    expect(outlineStep(cancelled).declined).toBeNull();
  });
});

describe("the plan", () => {
  test("is empty while the project has none, with no row made up", () => {
    expect(outlinePlan([])).toEqual([]);
    expect(projectOutline(newProject).plan).toEqual([]);
  });

  test("lists a started removal's steps after the plan's own, and alone without a plan", () => {
    const onOpen = () => {};
    const removal = {
      steps: [
        {
          key: "step",
          title: "Take down",
          statement: "Take down what is published.",
          state: "running" as const,
          startedAt: "2026-11-20T10:00:00Z",
        },
      ],
      onOpen,
    };
    const row = {
      name: "Take down",
      state: "running",
      startedAt: "2026-11-20T10:00:00Z",
      summary: "Take down what is published.",
      onOpen,
    };
    const { plan } = projectOutline({ ...coordinatorPlan, removal });
    expect(plan.slice(0, -1)).toEqual(projectOutline(coordinatorPlan).plan);
    expect(plan.at(-1)).toMatchObject(row);
    expect(projectOutline({ ...newProject, removal }).plan).toMatchObject([
      row,
    ]);
  });

  test("lists the unfinished steps of a plan the coordinator wrote, each named and standing as saved", () => {
    const rows = projectOutline(coordinatorPlan).plan;
    expect(rows.map((row) => [row.name, row.state])).toEqual([
      ["Ask which format to read", "needs_you"],
      ["Build the order import tool", "to_do"],
      ["Try the tool on last week's orders", "to_do"],
    ]);
  });

  test("a finished group and a finished step outside one are no longer listed", () => {
    const rows = outlinePlan([
      planGroup("built", "Build", [planStep("build", "done")], {
        state: "done",
        finished: true,
      }),
      planStep("note", "done"),
      planStep("declined", "skipped"),
      planGroup("publish", "Publish", [
        planStep("check", "done"),
        planStep("send", "failed"),
      ]),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["check", "send"]);
  });

  test("a step that makes nothing is a row of its own, opening nothing", () => {
    const [ask] = projectOutline(coordinatorPlan).plan;
    expect(ask).toMatchObject({ opens: null });
  });

  test("each step row carries its own settings for its menu", () => {
    const rows = projectOutline(coordinatorPlan).plan;
    expect(rows[1]!.steps).toEqual([
      {
        id: "tool",
        name: "Build the order import tool",
        state: "to_do",
        askFirst: true,
        declined: null,
      },
    ]);
    expect(rows[2]!.steps[0]!.declined).toBe(false);
  });
});

describe("the plan (ordering and opening)", () => {
  test("a ready-made plan's steps are listed in order, with no row for the plan itself", () => {
    const rows = projectOutline(planning).plan;
    expect(rows.map((row) => [row.id, row.state])).toEqual([
      ["brief", "done"],
      ["constraints", "done"],
      ["approaches", "running"],
      ["research", "to_do"],
      ["requirements", "needs_you"],
    ]);
  });

  test("a group's steps and steps outside it keep the plan's order", () => {
    const rows = outlinePlan([
      planStep("first", "failed"),
      planGroup("group", "A group", [planStep("inside", "running")]),
      planStep("last", "not_started"),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["first", "inside", "last"]);
  });

  test("a step opens what it made once the project has it, and not before", () => {
    const step = planStep("brief", "needs_you", { makes: ["problem_brief"] });
    expect(outlinePlan([step])[0]!.opens).toBeNull();
    expect(outlinePlan([step], [filed("problem_brief")])[0]).toMatchObject({
      opens: "problem_brief",
    });
  });

  test("a running step carries when it started and what its run last said", () => {
    const step = planStep("approaches", "running", {
      startedAt: "2026-11-24T10:00:00Z",
      summary: "Weighing three ways to take orders",
    });
    expect(outlinePlan([step])[0]).toMatchObject({
      startedAt: "2026-11-24T10:00:00Z",
      summary: "Weighing three ways to take orders",
    });
    expect(outlinePlan([planStep("next", "not_started")])[0]).toMatchObject({
      startedAt: null,
      summary: null,
    });
  });

  test("of several things a step makes, it opens the first the project has", () => {
    const step = planStep("write", "needs_you", { makes: ["plan", "notes"] });
    expect(outlinePlan([step], [filed("notes")])[0]!.opens).toBe("notes");
  });

  test("the step that makes the app opens it once it can be shown", () => {
    const step = planStep("build", "running", { makes: ["app"] });
    expect(outlinePlan([step])[0]!.opens).toBeNull();
    expect(outlinePlan([step], [], true)[0]!.opens).toBe(LIVE_TAB);
  });

  test("each step opens what it made among the project view.s documents", () => {
    const rows = projectOutline(building).plan;
    expect(rows.map((row) => row.opens)).toEqual([
      "problem_brief",
      "design",
      LIVE_TAB,
      null,
    ]);
  });
});

describe("the app", () => {
  test("is not built while the project has no app to show", () => {
    expect(outlineApp({ shown: false, state: "running" })).toBe("not_built");
    expect(projectOutline(planning).app).toBe("not_built");
  });

  test("is starting until the server says, since keeping the project open starts it", () => {
    expect(outlineApp({ shown: true, state: undefined })).toBe("starting");
  });

  test("reads as the server says once it has", () => {
    for (const state of [
      "not_built",
      "starting",
      "running",
      "stopped",
      "failed",
    ] as const)
      expect(outlineApp({ shown: true, state })).toBe(state);
    expect(projectOutline(building).app).toBe("running");
  });
});

describe("fileRows", () => {
  const filedDocument = (
    id: string,
    title: string,
    version: number,
  ): PaneDocument => ({
    id,
    title,
    status: wording.documentStatus.drafted(version),
    approved: false,
    unread: true,
  });

  test("a filed design is a single row opening its design tab", () => {
    const rows = fileRows([
      filedDocument("problem_brief", "Problem brief", 2),
      filedDocument("design", "Friendly", 1),
    ]);
    expect(rows.map((row) => row.opens)).toEqual(["problem_brief", "design"]);
    expect(new Set(rows.map((row) => row.name)).size).toBe(2);
  });

  test("known deliverable kinds show clean labels while custom files strip the project title prefix", () => {
    const rows = fileRows(
      [
        filedDocument("problem_brief", "HabitFlow — Problem Brief", 1),
        filedDocument(
          "product_requirements",
          "HabitFlow: Product Requirements Document",
          1,
        ),
        filedDocument("build_plan", "HabitFlow - Technical Build Plan", 1),
        filedDocument("user_manual", "HabitFlow User Manual", 1),
        filedDocument("design", "Habit Tracker — Warm Editorial", 1),
      ],
      "Habit Tracker",
    );
    expect(rows.map((row) => row.name)).toEqual([
      wording.deliverableFileLabels.problem_brief ?? "",
      wording.deliverableFileLabels.product_requirements ?? "",
      wording.deliverableFileLabels.build_plan ?? "",
      wording.deliverableFileLabels.user_manual ?? "",
      "Warm Editorial",
    ]);
  });

  test("approved and drafted files show clean file names with no status or version labels", () => {
    const approvedBrief: PaneDocument = {
      id: "problem_brief",
      title: "Problem brief",
      status: wording.documentStatus.approved(1),
      approved: true,
      unread: false,
    };
    const draftedPlan: PaneDocument = {
      id: "build_plan",
      title: "Build plan",
      status: wording.documentStatus.drafted(4),
      approved: false,
      unread: true,
    };
    const rows = fileRows([
      approvedBrief,
      draftedPlan,
      filedDocument("doc-1", "Notes", 1),
      filedDocument("doc-2", "  Notes ", 2),
    ]);
    expect(rows).toEqual([
      {
        id: "problem_brief",
        name: wording.deliverableFileLabels.problem_brief ?? "",
        opens: "problem_brief",
        files: [],
      },
      {
        id: "build_plan",
        name: wording.deliverableFileLabels.build_plan ?? "",
        opens: "build_plan",
        files: [],
      },
      {
        id: "doc-1",
        name: "Notes",
        opens: "doc-1",
        files: [],
      },
      {
        id: "doc-2",
        name: "  Notes ",
        opens: "doc-2",
        files: [],
      },
    ]);
    for (const row of rows) {
      expect("detail" in row).toBe(false);
      expect(row.name).not.toMatch(/Approved|Drafted|\bv\d+/);
    }
  });
});
