import {
  assert,
  choice,
  g,
  generated,
  host,
  test,
  type Choice,
} from "@anomaly/tear/mbt";
import { surfacePlacement, UiSlot } from "../../packages/plugin/src/index.ts";
import type { ConversationStatus } from "../../packages/schemas/src/conversation.ts";
import {
  roomStatus,
  type RoomStatus,
} from "../../apps/web/src/pages/workspace/prompt/room-status.ts";
import {
  choiceOnStopWriting,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  screenShowsTab,
  type Cover,
  type RoomSpaceDescriptor,
  type SpaceChoice,
} from "../../apps/web/src/pages/workspace/room/overlay.ts";
import { railStorageKey } from "../../apps/web/src/pages/workspace/sidebar/rail-key.ts";

type ProbeKind =
  | "state-and-decision"
  | "entries-without-state"
  | "invalid-slot";

type LayoutOutcome =
  | "none"
  | "feedback-visible"
  | "feedback-closed"
  | "approve"
  | "cancel"
  | "complete"
  | "error"
  | "close-sheet"
  | "close-project"
  | "blur-writing";

type LayoutAction =
  | {
      readonly kind: "open-surface";
      readonly slot: UiSlot;
      readonly shows: string | null;
    }
  | { readonly kind: "send-feedback" }
  | {
      readonly kind: "finish-turn";
      readonly outcome: "approve" | "cancel" | "complete";
    }
  | { readonly kind: "error-turn" }
  | {
      readonly kind: "open-project-tab";
      readonly tab: string;
      readonly writing: boolean;
    }
  | { readonly kind: "blur-writing" }
  | { readonly kind: "close-project" }
  | { readonly kind: "open-space" }
  | { readonly kind: "close-sheet" }
  | { readonly kind: "check-rail-keys"; readonly a: string; readonly b: string }
  | {
      readonly kind: "probe-invalid-placement";
      readonly probe: ProbeKind;
    };

type LayoutApp = {
  nextSurfaceId: number;
  conversationSeq: number;
  conversationStatus: ConversationStatus;
  space: RoomSpaceDescriptor | null;
  designApproved: boolean;
  projectOpen: boolean;
  paneShown: string | null;
  writingInProject: boolean;
  userChoice: { key: string | null; choice: SpaceChoice };
  choiceBeforeBlur: SpaceChoice | null;
  paneBeforeFeedback: { projectOpen: boolean; paneShown: string | null } | null;
  closedFromTabOverlay: boolean;
  lastOutcome: LayoutOutcome;
  negativeProbesRun: number;
  negativeProbesThrew: number;
  railChecksRun: number;
  railKeysValid: boolean;
};

type LayoutSnapshot = {
  readonly conversationSeq: number;
  readonly conversationStatus: ConversationStatus;
  readonly side: RoomSpaceDescriptor | null;
  readonly sideKey: string | null;
  readonly designApproved: boolean;
  readonly projectOpen: boolean;
  readonly paneShown: string | null;
  readonly choice: SpaceChoice;
  readonly choiceBeforeBlur: SpaceChoice | null;
  readonly paneBeforeFeedback: {
    readonly projectOpen: boolean;
    readonly paneShown: string | null;
  } | null;
  readonly cover: Cover;
  readonly status: RoomStatus | null;
  readonly closedFromTabOverlay: boolean;
  readonly lastOutcome: LayoutOutcome;
  readonly negativeProbesRun: number;
  readonly negativeProbesThrew: number;
  readonly railChecksRun: number;
  readonly railKeysValid: boolean;
};

const EmptySchema = UiSlot;

const UI_SLOTS: readonly UiSlot[] = [
  "stage",
  "canvas",
  "rail",
  "corner",
  "modal",
  "inline",
  "composer",
];

const RAW_SHOWS = ["design", "problem_brief", "build_plan"] as const;
const TABS = ["design_option", "problem_brief", "build_plan"] as const;

const FILED_DOCS: readonly { id: string }[] = [
  { id: "problem_brief" },
  { id: "build_plan" },
  { id: "design" },
  { id: "design_option" },
];

function syncDerived(app: LayoutApp) {
  const side = app.space?.place === "page" ? app.space : null;
  const choice: SpaceChoice =
    side === null
      ? NO_CHOICE
      : app.userChoice.key === side.key
        ? app.userChoice.choice
        : choiceOnWait(NO_CHOICE, side, {
            projectOpen: app.projectOpen,
            writing: app.writingInProject,
          });
  const cover = coverOf({
    projectOpen: app.projectOpen,
    space: side,
    choice,
    paneShown: app.paneShown,
  });
  const status = roomStatus({
    sending: false,
    thinking: app.conversationStatus === "working",
    plan: [],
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
        approved: app.designApproved,
      },
    ],
    app: null,
    asking: app.space !== null,
    projectOpen: app.projectOpen,
  });
  return { side, choice, cover, status };
}

function runNegativePlacementProbe(probe: ProbeKind): boolean {
  try {
    if (probe === "state-and-decision") {
      surfacePlacement(
        {
          slot: "stage",
          input: EmptySchema,
          output: EmptySchema,
          state: () => ({ ready: true }),
          decision: {
            accept: "Approve",
            offer: () => undefined,
          },
        },
        "probe:state-and-decision",
      );
      return false;
    }
    if (probe === "entries-without-state") {
      surfacePlacement(
        {
          slot: "rail",
          input: EmptySchema,
          output: EmptySchema,
          entries: {
            "top-right": {
              status: () => undefined,
            },
          },
        },
        "probe:entries-without-state",
      );
      return false;
    }
    surfacePlacement(
      {
        slot: "legacy-sheet" as UiSlot,
        input: EmptySchema,
        output: EmptySchema,
      },
      "probe:invalid-slot",
    );
    return false;
  } catch {
    return true;
  }
}

function assertEventLogInvariants(snap: LayoutSnapshot): void {
  if (snap.conversationStatus !== "question") {
    assert(
      snap.side === null && snap.cover.kind !== "space",
      "no-space-without-open-question",
      `Space ${String(snap.sideKey)} lingered while status=${snap.conversationStatus}`,
    );
  }
  if (
    snap.side?.shows === "design_option" &&
    snap.projectOpen &&
    snap.paneShown === "design_option"
  ) {
    if (snap.cover.kind === "space") {
      assert(
        snap.cover.over === "tab",
        "design-review-stands-in-for-design-tab",
        `Expected cover.over="tab", got ${snap.cover.over}`,
      );
    }
  }
  if (snap.lastOutcome === "close-sheet" && snap.closedFromTabOverlay) {
    assert(
      !snap.projectOpen && snap.cover.kind === "chat",
      "one-click-close-resolves-to-chat",
      `Closing a tab-overlay sheet left cover=${snap.cover.kind} projectOpen=${String(snap.projectOpen)}`,
    );
  }
  if (snap.lastOutcome === "feedback-visible") {
    assert(
      snap.projectOpen &&
        snap.paneShown === "design_option" &&
        snap.cover.kind === "project",
      "feedback-from-visible-review-keeps-design-pane",
      "Feedback from visible design review did not keep the event-log design pane open",
    );
  }
  if (
    snap.lastOutcome === "feedback-closed" &&
    snap.paneBeforeFeedback !== null
  ) {
    assert(
      snap.projectOpen === snap.paneBeforeFeedback.projectOpen &&
        snap.paneShown === snap.paneBeforeFeedback.paneShown,
      "feedback-from-hidden-review-preserves-current-view",
      "Feedback when the review screen was hidden unexpectedly changed the open project pane",
    );
  }
  if (snap.lastOutcome === "blur-writing" && snap.choiceBeforeBlur !== null) {
    assert(
      snap.choice.kind === snap.choiceBeforeBlur.kind,
      "writing-blur-does-not-hijack",
      `Blurring a comment field changed choice from ${snap.choiceBeforeBlur.kind} to ${snap.choice.kind}`,
    );
  }
}

function assertStatusPillInvariants(snap: LayoutSnapshot): void {
  if (snap.conversationStatus !== "working" || snap.side !== null) return;
  if (snap.projectOpen) {
    assert(
      snap.status !== null &&
        snap.status.state === "working" &&
        snap.status.action === null,
      "single-working-pill-when-covered",
      "Expected a single actionless Thinking status pill while covered",
    );
    return;
  }
  if (!snap.designApproved) {
    assert(
      snap.status !== null &&
        snap.status.state === "working" &&
        snap.status.action?.kind === "openDocument" &&
        snap.status.action.id === "design_option",
      "mid-step-reopen-pill-when-closed",
      "Expected Thinking pill with Open action for unapproved design_option when pane is closed",
    );
  }
}

function assertCoverAndMiscInvariants(snap: LayoutSnapshot): void {
  if (snap.sideKey === null) {
    const expectedKind = snap.projectOpen ? "project" : "chat";
    assert(
      snap.cover.kind === expectedKind,
      "cover-matches-project-when-no-space",
      `Expected cover ${expectedKind}, got ${snap.cover.kind}`,
    );
  } else if (
    snap.choice.kind === "closed" &&
    snap.choice.key === snap.sideKey
  ) {
    assert(
      snap.cover.kind !== "space",
      "closed-space-never-covers",
      "A closed space still covered the room",
    );
  } else if (snap.choice.kind === "opened") {
    assert(
      snap.cover.kind === "space",
      "opened-space-covers",
      "An explicitly opened space did not cover the room",
    );
  }
  assert(
    snap.negativeProbesRun === snap.negativeProbesThrew,
    "invalid-surface-placement-throws",
    `Only ${String(snap.negativeProbesThrew)}/${String(snap.negativeProbesRun)} invalid surfacePlacement probes threw`,
  );
  assert(
    snap.railKeysValid,
    "rail-storage-keys-valid",
    "railStorageKey produced an invalid or colliding key",
  );
}

const layoutHost = host<LayoutApp, LayoutAction, { ok: true }, LayoutSnapshot>({
  open() {
    return {
      nextSurfaceId: 1,
      conversationSeq: 0,
      conversationStatus: "idle",
      space: null,
      designApproved: false,
      projectOpen: false,
      paneShown: null,
      writingInProject: false,
      userChoice: { key: null, choice: NO_CHOICE },
      choiceBeforeBlur: null,
      paneBeforeFeedback: null,
      closedFromTabOverlay: false,
      lastOutcome: "none",
      negativeProbesRun: 0,
      negativeProbesThrew: 0,
      railChecksRun: 0,
      railKeysValid: true,
    };
  },

  act(app, action) {
    app.choiceBeforeBlur = null;
    app.paneBeforeFeedback = null;
    app.closedFromTabOverlay = false;

    if (action.kind === "open-surface") {
      const placement = surfacePlacement(
        {
          slot: action.slot,
          input: EmptySchema,
          output: EmptySchema,
        },
        `mbt:${action.slot}`,
      );
      const place: RoomSpaceDescriptor["place"] = placement.mainPane
        ? "page"
        : placement.slot === "modal"
          ? "modal"
          : "box";
      const key = `surface-${String(app.nextSurfaceId++)}`;
      const resolvedShows =
        action.shows === null
          ? null
          : (screenShowsTab(action.shows, FILED_DOCS) ?? action.shows);
      app.space = {
        key,
        title: placement.slot,
        place,
        shows: resolvedShows,
      };
      app.conversationSeq += 1;
      app.conversationStatus = "question";
      app.lastOutcome = "none";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "send-feedback") {
      const { side, cover } = syncDerived(app);
      if (side !== null && side.shows === "design_option") {
        const wasVisible = cover.kind === "space";
        app.space = null;
        app.conversationSeq += 1;
        app.conversationStatus = "working";
        if (wasVisible) {
          app.projectOpen = true;
          app.paneShown = "design_option";
          app.lastOutcome = "feedback-visible";
        } else {
          app.paneBeforeFeedback = {
            projectOpen: app.projectOpen,
            paneShown: app.paneShown,
          };
          app.lastOutcome = "feedback-closed";
        }
      }
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "finish-turn") {
      app.conversationSeq += 1;
      app.conversationStatus = "idle";
      if (action.outcome === "approve") {
        app.designApproved = true;
        app.space = null;
        app.projectOpen = false;
        app.paneShown = null;
        app.writingInProject = false;
      } else if (action.outcome === "cancel") {
        app.space = null;
      }
      app.lastOutcome = action.outcome;
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "error-turn") {
      app.conversationSeq += 1;
      app.conversationStatus = "error";
      app.space = null;
      app.lastOutcome = "error";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "open-project-tab") {
      const { side, choice } = syncDerived(app);
      if (side !== null) {
        app.userChoice = {
          key: side.key,
          choice: choiceOnTab(choice, side, action.tab),
        };
      }
      app.projectOpen = true;
      app.paneShown = action.tab;
      app.writingInProject = action.writing;
      app.lastOutcome = "none";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "blur-writing") {
      const { side, choice } = syncDerived(app);
      app.choiceBeforeBlur = choice;
      app.userChoice = choiceOnStopWriting(
        app.userChoice,
        side,
        app.writingInProject,
      );
      app.writingInProject = false;
      app.lastOutcome = "blur-writing";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "close-project") {
      app.projectOpen = false;
      app.paneShown = null;
      app.writingInProject = false;
      app.lastOutcome = "close-project";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "open-space") {
      const { side } = syncDerived(app);
      if (side !== null) {
        app.userChoice = { key: side.key, choice: { kind: "opened" } };
      }
      app.lastOutcome = "none";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "close-sheet") {
      const { side, cover } = syncDerived(app);
      if (side !== null) {
        app.userChoice = {
          key: side.key,
          choice: { kind: "closed", key: side.key },
        };
      }
      if (cover.kind === "space" && cover.over === "tab") {
        app.closedFromTabOverlay = true;
        app.projectOpen = false;
        app.paneShown = null;
        app.writingInProject = false;
      }
      app.lastOutcome = "close-sheet";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "check-rail-keys") {
      const keyA = railStorageKey(action.a);
      const keyB = railStorageKey(action.b);
      app.railChecksRun += 1;
      const prefixOk =
        keyA.startsWith("corbits-builder:rail:") &&
        keyB.startsWith("corbits-builder:rail:");
      const distinctOk = action.a === action.b ? keyA === keyB : keyA !== keyB;
      if (!prefixOk || !distinctOk) {
        app.railKeysValid = false;
      }
      return { ok: true };
    }

    app.negativeProbesRun += 1;
    if (runNegativePlacementProbe(action.probe)) {
      app.negativeProbesThrew += 1;
    }
    return { ok: true };
  },

  observe(app) {
    const { side, choice, cover, status } = syncDerived(app);
    return {
      conversationSeq: app.conversationSeq,
      conversationStatus: app.conversationStatus,
      side,
      sideKey: side?.key ?? null,
      designApproved: app.designApproved,
      projectOpen: app.projectOpen,
      paneShown: app.paneShown,
      choice,
      choiceBeforeBlur: app.choiceBeforeBlur,
      paneBeforeFeedback: app.paneBeforeFeedback,
      cover,
      status,
      closedFromTabOverlay: app.closedFromTabOverlay,
      lastOutcome: app.lastOutcome,
      negativeProbesRun: app.negativeProbesRun,
      negativeProbesThrew: app.negativeProbesThrew,
      railChecksRun: app.railChecksRun,
      railKeysValid: app.railKeysValid,
    };
  },
});

export default test<LayoutAction, undefined, { layout: typeof layoutHost }>({
  id: "seven-slot-layout",
  description:
    "Verifies 7-slot surfacePlacement, event-log overlay transitions, 1-click tab close, single working status pill with mid-step reopen, and rail storage keys.",
  maxSteps: 40,
  hosts: { layout: layoutHost },

  choices(w) {
    const snap = w.snapshots.layout;
    const out: Choice<LayoutAction>[] = [
      generated(
        "open-surface",
        g.object({
          kind: "open-surface" as const,
          slot: g.element(UI_SLOTS),
          shows: g.option(g.element(RAW_SHOWS)),
        }),
        4,
      ),
      generated(
        "open-project-tab",
        g.object({
          kind: "open-project-tab" as const,
          tab: g.element(TABS),
          writing: g.bool(),
        }),
        3,
      ),
      generated(
        "probe-invalid-placement",
        g.object({
          kind: "probe-invalid-placement" as const,
          probe: g.element<ProbeKind>([
            "state-and-decision",
            "entries-without-state",
            "invalid-slot",
          ]),
        }),
        2,
      ),
      generated(
        "check-rail-keys",
        g.object({
          kind: "check-rail-keys" as const,
          a: g.alphanumeric({ minLen: 1, maxLen: 12 }),
          b: g.alphanumeric({ minLen: 1, maxLen: 12 }),
        }),
        1,
      ),
    ];

    if (snap.side !== null) {
      if (snap.side.shows === "design_option") {
        out.push(choice({ kind: "send-feedback" as const }, 5));
      }
      out.push(
        generated(
          "finish-turn",
          g.object({
            kind: "finish-turn" as const,
            outcome: g.element<"approve" | "cancel">(["approve", "cancel"]),
          }),
          3,
        ),
      );
      out.push(choice({ kind: "close-sheet" as const }, 4));
      out.push(choice({ kind: "open-space" as const }, 2));
    }

    if (snap.conversationStatus === "working") {
      out.push(
        choice({ kind: "finish-turn" as const, outcome: "complete" }, 5),
      );
      out.push(choice({ kind: "error-turn" as const }, 3));
    }

    if (snap.projectOpen) {
      out.push(choice({ kind: "close-project" as const }, 2));
      out.push(choice({ kind: "blur-writing" as const }, 2));
    }

    return out;
  },

  act(w, action) {
    w.hosts.layout.send(action);
  },

  check(w) {
    const snap = w.snapshots.layout;
    assertEventLogInvariants(snap);
    assertStatusPillInvariants(snap);
    assertCoverAndMiscInvariants(snap);
  },
});
