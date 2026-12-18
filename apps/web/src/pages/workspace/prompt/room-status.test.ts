import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { statusRooms as rooms } from "./sample-projects.testing.ts";
import { roomPhase, roomStatus, type RoomPhaseFacts } from "./room-status.ts";

const text = wording.promptBox.status;

describe("what the status line says", () => {
  test("a quiet project shows no line", () => {
    expect(roomStatus(rooms.quiet)).toBeNull();
  });

  test("a message on its way wins over the coordinator thinking", () => {
    expect(roomStatus(rooms.sending)).toEqual({
      state: "working",
      label: text.sending,
      action: null,
    });
  });

  test("the coordinator thinking, with no child director at work", () => {
    expect(roomStatus(rooms.thinking)).toEqual({
      state: "working",
      label: text.thinking,
      action: null,
    });
  });

  test("the coordinator thinking with an unapproved design option offers Open when closed, and plain Thinking when open", () => {
    const withDesign = {
      ...rooms.thinking,
      documents: [
        {
          id: "problem_brief",
          title: "Problem brief",
          version: 1,
          seen: true,
          approved: true,
        },
        {
          id: "design_option",
          title: "Design option",
          version: 1,
          seen: true,
          approved: false,
        },
      ],
    };
    expect(roomStatus(withDesign)).toEqual({
      state: "working",
      label: text.thinking,
      action: { label: text.open, kind: "openDocument", id: "design_option" },
    });
    expect(roomStatus({ ...withDesign, projectOpen: true })).toEqual({
      state: "working",
      label: text.thinking,
      action: null,
    });
  });

  test("the coordinator thinking offers Open for an unapproved document produced by a running plan step", () => {
    const runningPlan = [
      {
        id: "s-1",
        title: "Write the build plan",
        plugin: "builder",
        action: "save",
        kind: "director" as const,
        input: {},
        askFirst: false,
        state: "running" as const,
        finished: false,
        makes: ["build_plan"],
      },
    ];
    expect(
      roomStatus({
        ...rooms.thinking,
        plan: runningPlan,
        documents: [
          {
            id: "build_plan",
            title: "Build plan",
            version: 1,
            seen: true,
            approved: false,
          },
        ],
      }),
    ).toEqual({
      state: "working",
      label: text.thinking,
      action: { label: text.open, kind: "openDocument", id: "build_plan" },
    });
    expect(
      roomStatus({
        ...rooms.thinking,
        plan: runningPlan,
        documents: [
          {
            id: "build_plan",
            title: "Build plan",
            version: 1,
            seen: true,
            approved: true,
          },
        ],
      }),
    ).toEqual({
      state: "working",
      label: text.thinking,
      action: null,
    });
  });

  test("the coordinator thinking ignores unrelated unapproved documents (such as Problem brief) and material uploads", () => {
    expect(
      roomStatus({
        ...rooms.thinking,
        documents: [
          {
            id: "problem_brief",
            title: "Problem brief",
            version: 1,
            seen: true,
            approved: false,
          },
          {
            id: "product_requirements",
            title: "Product requirements",
            version: 1,
            seen: true,
            approved: true,
          },
          {
            id: "material:att-1",
            title: "spec.pdf",
            version: 1,
            seen: false,
            approved: false,
          },
        ],
      }),
    ).toEqual({
      state: "working",
      label: text.thinking,
      action: null,
    });
  });

  test("a stopped step of the plan, inside a group, offers Try again, neutral", () => {
    expect(roomStatus(rooms.stepFailed)).toMatchObject({
      state: "ready",
      label: text.stopped("Build the app"),
      action: { kind: "tryAgain" },
    });
  });

  test("the newest version the person has not opened, with Open", () => {
    expect(roomStatus(rooms.newVersion)).toEqual({
      state: "ready",
      label: text.ready("Build plan", 3),
      action: { label: text.open, kind: "openDocument", id: "build_plan" },
    });
  });

  test("a version waiting to be approved has no line of its own", () => {
    expect(roomStatus(rooms.approving)).toBeNull();
  });

  test("a version is not ready while the box asks a question", () => {
    expect(roomStatus(rooms.answering)).toBeNull();
  });

  test("no line shows while the box asks something, whatever else is going on", () => {
    expect(roomStatus(rooms.appRunningAsking)).toBeNull();
    expect(roomStatus(rooms.writingAsking)).toBeNull();
  });

  test("a first version is ready without its number", () => {
    const firstLabel = text.ready("Build plan", 1);
    expect(firstLabel).not.toContain("1");
    expect(text.ready("Build plan", 3)).toContain("3");
    expect(roomStatus(rooms.firstVersion)?.label).toBe(firstLabel);
  });

  test("the running app, once everything is opened", () => {
    expect(roomStatus(rooms.appRunning)).toEqual({
      state: "running",
      label: text.appRunning,
      action: { label: text.open, kind: "openApp" },
    });
  });

  test("does not resurface an older unopened document once newer work is opened", () => {
    expect(
      roomStatus({
        ...rooms.appRunning,
        documents: [
          {
            id: "problem_brief",
            title: "Problem Brief",
            version: 1,
            seen: false,
          },
          {
            id: "user_manual",
            title: "User Manual",
            version: 1,
            seen: true,
          },
        ],
      }),
    ).toEqual({
      state: "running",
      label: text.appRunning,
      action: { label: text.open, kind: "openApp" },
    });
  });

  test("the open project hears nothing that only opens it", () => {
    expect(roomStatus(rooms.appRunningOpen)).toBeNull();
  });

  test("an app that did not start opens to say why", () => {
    expect(roomStatus(rooms.appFailed)).toEqual({
      state: "failed",
      label: text.appFailed,
      action: { label: text.open, kind: "openApp" },
    });
  });

  test("an app still starting says nothing on its own", () => {
    expect(roomStatus(rooms.appStarting)).toBeNull();
  });
});

describe("where the room stands with its coordinator", () => {
  const quiet: RoomPhaseFacts = {
    status: "active",
    conversationStatus: "idle",
    liveStreaming: false,
    sending: false,
    failed: false,
    providerMissing: false,
  };

  test("a quiet room neither thinks nor keeps the composer waiting", () => {
    expect(roomPhase(quiet)).toMatchObject({
      parked: false,
      thinking: false,
      streaming: false,
      composerWaits: false,
      composerDisabled: false,
    });
  });

  test("working status shows thinking and streams when live deltas arrive", () => {
    expect(
      roomPhase({ ...quiet, conversationStatus: "working" }),
    ).toMatchObject({ thinking: true, streaming: false });
    expect(
      roomPhase({
        ...quiet,
        conversationStatus: "working",
        liveStreaming: true,
      }),
    ).toMatchObject({ thinking: true, streaming: true });
  });

  test("an open question parks the room without thinking or streaming", () => {
    expect(
      roomPhase({
        ...quiet,
        conversationStatus: "question",
        liveStreaming: true,
      }),
    ).toMatchObject({ parked: true, thinking: false, streaming: false });
  });

  test("an archived project neither thinks nor parks", () => {
    expect(
      roomPhase({
        ...quiet,
        status: "archived",
        conversationStatus: "working",
      }),
    ).toMatchObject({ parked: false, thinking: false, streaming: false });
  });

  test("a stale local send failure does not hide server-confirmed working", () => {
    expect(
      roomPhase({ ...quiet, conversationStatus: "working", failed: true }),
    ).toMatchObject({ thinking: true });
    expect(roomPhase({ ...quiet, sending: false, failed: true })).toMatchObject(
      { thinking: false },
    );
  });

  test("a message on its way keeps the composer waiting and thinking", () => {
    expect(roomPhase({ ...quiet, sending: true })).toMatchObject({
      busy: true,
      composerWaits: true,
      thinking: true,
    });
  });

  test("no model provider disables the composer without it waiting", () => {
    expect(roomPhase({ ...quiet, providerMissing: true })).toMatchObject({
      composerWaits: false,
      composerDisabled: true,
    });
  });
});
