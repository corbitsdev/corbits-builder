import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { roomDock, type DockRoom } from "./room-dock.ts";
import { statusRooms } from "./sample-projects.testing.ts";

const none = () => {};

const ready: DockRoom = {
  archived: false,
  restore: { restoring: false, fault: null, onRestore: none },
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
          onRetryConversation: onRetry,
        },
      }),
    ).toMatchObject({
      conversationFault: "Provider rate limit exceeded.",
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

  test("work runs while the coordinator thinks or streams or a plan step runs, whatever is being sent", () => {
    const running: DockRoom["composer"]["promptBox"]["facts"]["plan"] = [
      {
        id: "write-brief",
        title: "Write brief",
        plugin: "writer",
        action: "write",
        input: {},
        askFirst: false,
        state: "running",
        finished: false,
        kind: "director",
      },
    ];
    const either = [false, true];
    for (const busy of either)
      for (const thinking of either)
        for (const streaming of either)
          for (const planRunning of either)
            expect(
              roomDock({
                ...ready,
                phase: { ...ready.phase, busy, thinking, streaming },
                composer: {
                  ...ready.composer,
                  promptBox: {
                    ...ready.composer.promptBox,
                    facts: {
                      ...statusRooms.quiet,
                      plan: planRunning ? running : [],
                    },
                  },
                },
              }),
            ).toMatchObject({
              busy,
              working: thinking || streaming || planRunning,
            });
  });
});
