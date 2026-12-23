import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { roomDock, type DockRoom } from "./room-dock.ts";
import { statusRooms } from "./sample-projects.testing.ts";

type PlanSteps = DockRoom["composer"]["promptBox"]["facts"]["plan"];

const ready: DockRoom = {
  archived: false,
  restore: { restoring: false, fault: null, onRestore: none },
  folderMissing: null,
  removal: null,
  providerMissing: false,
  phase: {
    busy: false,
    composerWaits: false,
    streaming: false,
    thinking: false,
  },
  composer: {
    box: {
      text: "",
      onTextChange: none,
      inputRef: { current: null },
      attachments: {
        files: [],
        accept: null,
        fault: null,
        onAdd: none,
        onRemove: none,
      },
      sendFault: null,
    },
    onSend: none,
    onEnableAi: none,
    suggestedReplies: [],
    onReply: none,
    questionOpen: false,
    screenReply: undefined,
    nothingFiled: false,
    promptBox: {
      facts: statusRooms.quiet,
      status: null,
      decides: false,
    },
    comments: null,
    folder: null,
  },
};

const drafted = {
  count: 2,
  blocked: null,
  sending: false,
  onSend: none,
  onShow: none,
  onRemove: none,
};

const runningStep: PlanSteps[number] = {
  id: "write-brief",
  title: "Write brief",
  plugin: "writer",
  action: "write",
  input: {},
  askFirst: false,
  state: "running",
  finished: false,
  kind: "director",
};

function none() {}

describe("what the foot of the room holds", () => {
  test("an archived project offers to restore it, whatever else stands", () => {
    expect(
      roomDock({
        ...ready,
        archived: true,
        providerMissing: true,
      }),
    ).toMatchObject({ kind: "archived", restoring: false, fault: null });
  });

  test("a folder project whose folder is gone offers to look again in place of the composer", () => {
    const folderMissing = {
      path: "/Users/ada/src/shop",
      retrying: false,
      onRetry: none,
    };
    expect(roomDock({ ...ready, folderMissing })).toMatchObject({
      kind: "folder_missing",
      path: "/Users/ada/src/shop",
    });
    expect(roomDock({ ...ready, archived: true, folderMissing })).toMatchObject(
      { kind: "archived" },
    );
  });

  test("a project ready to delete offers that in place of the composer, unless it is archived", () => {
    const removal: DockRoom["removal"] = {
      status: "ready",
      approved: [],
      left: 0,
      actions: null,
    };
    expect(roomDock({ ...ready, removal })).toEqual({
      kind: "removal_ready",
      removal,
    });
    expect(roomDock({ ...ready, archived: true, removal })).toMatchObject({
      kind: "archived",
    });
    const blocked = { ...removal, status: "blocked" } as const;
    expect(roomDock({ ...ready, removal: blocked })).toMatchObject({
      kind: "composer",
      removal: blocked,
    });
  });

  test("a missing provider keeps the composer, which offers to connect one", () => {
    expect(
      roomDock({
        ...ready,
        providerMissing: true,
      }),
    ).toMatchObject({ kind: "composer", needsProvider: true, disabled: false });
  });
});

describe("what the composer shows in the dock", () => {
  test("words or comments beside a screen asking to approve something ask for changes instead", () => {
    const deciding = (
      text: string,
      comments: DockRoom["composer"]["comments"],
    ) =>
      roomDock({
        ...ready,
        composer: {
          ...ready.composer,
          box: { ...ready.composer.box, text },
          promptBox: { ...ready.composer.promptBox, decides: true },
          comments,
        },
      });
    const makeChanges = wording.promptBox.waiting.makeChanges;
    expect(deciding("Make the header blue", null)).toMatchObject({
      sendLabel: makeChanges,
    });
    expect(deciding("  ", drafted)).toMatchObject({ sendLabel: makeChanges });
    expect(deciding("  ", null)).toMatchObject({ sendLabel: null });
    expect(
      roomDock({
        ...ready,
        composer: {
          ...ready.composer,
          box: { ...ready.composer.box, text: "Make the header blue" },
        },
      }),
    ).toMatchObject({ sendLabel: null });
  });

  test("comment drafts stand in the composer's row only while there are some", () => {
    expect(
      roomDock({
        ...ready,
        composer: { ...ready.composer, comments: drafted },
      }),
    ).toMatchObject({ comments: 2, commentsBlocked: null });
    expect(roomDock(ready)).not.toHaveProperty("comments");
  });

  test("a conversation error surfaces on the composer with retry when ready", () => {
    const onRetry = () => {};
    expect(
      roomDock({
        ...ready,
        composer: {
          ...ready.composer,
          conversationFault: "Provider rate limit exceeded.",
          conversationFaultCode: "rate-limited",
          onRetryConversation: onRetry,
        },
      }),
    ).toMatchObject({
      conversationFault: "Provider rate limit exceeded.",
      conversationFaultCode: "rate-limited",
      onRetryConversation: onRetry,
    });
    const withoutRetry = roomDock({
      ...ready,
      providerMissing: true,
      composer: {
        ...ready.composer,
        conversationFault: "Provider not connected.",
        onRetryConversation: onRetry,
      },
    });
    expect(withoutRetry).toMatchObject({
      conversationFault: "Provider not connected.",
    });
    expect(withoutRetry).not.toHaveProperty("onRetryConversation");
  });

  test.each<[string, Partial<DockRoom["phase"]>, PlanSteps, boolean]>([
    ["a message being sent is not work", { busy: true }, [], false],
    ["the coordinator thinking is work", { thinking: true }, [], true],
    ["the coordinator streaming is work", { streaming: true }, [], true],
    ["a running plan step is work", {}, [runningStep], true],
  ])("%s", (_, phase, plan, working) => {
    expect(
      roomDock({
        ...ready,
        phase: { ...ready.phase, ...phase },
        composer: {
          ...ready.composer,
          promptBox: {
            ...ready.composer.promptBox,
            facts: { ...statusRooms.quiet, plan },
          },
        },
      }),
    ).toMatchObject({ working });
  });
});
