import {
  assert,
  choice,
  g,
  generated,
  host,
  test,
  type Choice,
} from "@anomaly/tear/mbt";
import {
  surfacePlacement,
  UiSlot,
  type PersistenceMode,
} from "../../packages/plugin/src/index.ts";
import {
  choiceOnGone,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type Cover,
  type SpaceChoice,
} from "../../apps/web/src/pages/workspace/room/overlay.ts";
import {
  resolveStickyCache,
  resolveStickySide,
  type RoomSpaceDescriptor,
  type StickyCache,
  type StickySideState,
} from "../../apps/web/src/pages/workspace/room/sticky-state.ts";
import { railStorageKey } from "../../apps/web/src/pages/workspace/sidebar/rail-key.ts";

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

const PERSISTENCE_MODES: readonly PersistenceMode[] = [
  "sticky",
  "turn",
  "pinned",
];

const TABS = ["design", "layout", "publish", "plan"] as const;

const LEGACY_FIELDS = [
  "places",
  "data",
  "cancels",
  "heldBack",
  "shows",
  "render",
  "status",
] as const;

type ResolvedNode = {
  readonly key: string;
  readonly revision: number;
  readonly resolved: boolean;
};

type ProbeKind =
  | "legacy-field"
  | "state-and-decision"
  | "entries-without-state"
  | "invalid-slot"
  | "invalid-persistence";

type LayoutAction =
  | {
      readonly kind: "open-surface";
      readonly slot: UiSlot;
      readonly persistence: PersistenceMode;
      readonly shows: string | null;
      readonly opensOverProject: boolean;
      readonly withResolvedProps: boolean;
    }
  | { readonly kind: "resolve-props" }
  | { readonly kind: "send-feedback" }
  | { readonly kind: "start-working" }
  | {
      readonly kind: "finish-turn";
      readonly outcome: "approve" | "cancel" | "complete";
    }
  | {
      readonly kind: "open-project-tab";
      readonly tab: string;
      readonly writing: boolean;
    }
  | { readonly kind: "close-project" }
  | { readonly kind: "open-space" }
  | { readonly kind: "explicit-close" }
  | { readonly kind: "check-rail-keys"; readonly a: string; readonly b: string }
  | {
      readonly kind: "probe-invalid-placement";
      readonly probe: ProbeKind;
      readonly legacyField: (typeof LEGACY_FIELDS)[number];
    };

type LayoutApp = {
  nextSurfaceId: number;
  nextRevision: number;
  space: RoomSpaceDescriptor | null;
  liveNode: ResolvedNode | null;
  stickyState: StickySideState;
  stickyCache: StickyCache<ResolvedNode>;
  working: boolean;
  stickyFeedbackKey: string | null;
  projectOpen: boolean;
  paneShown: string | null;
  writingInProject: boolean;
  choice: SpaceChoice;
  prevSideKey: string | null;
  lastOutcome:
    | "none"
    | "feedback"
    | "approve"
    | "cancel"
    | "complete"
    | "close";
  latestRevisionByKey: Map<string, number>;
  negativeProbesRun: number;
  negativeProbesThrew: number;
  railChecksRun: number;
  railKeysValid: boolean;
};

type LayoutSnapshot = {
  readonly liveSpaceKey: string | null;
  readonly livePlace: RoomSpaceDescriptor["place"] | null;
  readonly livePersistence: PersistenceMode | null;
  readonly stickySideKey: string | null;
  readonly observedWorking: boolean;
  readonly stickyUpdating: boolean;
  readonly stickyCacheKey: string | null;
  readonly stickyCacheRevision: number | null;
  readonly expectedLatestRevision: number | null;
  readonly sideKey: string | null;
  readonly working: boolean;
  readonly stickyFeedbackKey: string | null;
  readonly projectOpen: boolean;
  readonly paneShown: string | null;
  readonly choice: SpaceChoice;
  readonly cover: Cover;
  readonly lastOutcome: LayoutApp["lastOutcome"];
  readonly negativeProbesRun: number;
  readonly negativeProbesThrew: number;
  readonly railChecksRun: number;
  readonly railKeysValid: boolean;
};

function syncDerived(app: LayoutApp) {
  const liveSide = app.space?.place === "page" ? app.space : null;
  app.stickyState = resolveStickySide({
    current: app.stickyState,
    space: app.space,
    working: app.working,
    stickyFeedbackKey: app.stickyFeedbackKey,
  });
  const stickySide = app.stickyState?.side ?? null;
  if (
    app.stickyFeedbackKey !== null &&
    stickySide?.key !== app.stickyFeedbackKey
  ) {
    app.stickyFeedbackKey = null;
  }
  const side = liveSide ?? stickySide;
  const stickyUpdating = liveSide === null && stickySide !== null;
  app.stickyCache = resolveStickyCache({
    current: app.stickyCache,
    space: app.space,
    node: app.liveNode,
    stickyUpdating,
    stickyKey: stickySide?.key ?? null,
  });
  const sideKey = side?.key ?? null;
  if (app.prevSideKey !== sideKey) {
    app.prevSideKey = sideKey;
    app.choice =
      side === null
        ? choiceOnGone(app.choice)
        : choiceOnWait(app.choice, side, {
            projectOpen: app.projectOpen,
            writing: app.writingInProject,
          });
  }
  const cover = coverOf({
    projectOpen: app.projectOpen,
    space: side,
    choice: app.choice,
    paneShown: app.paneShown,
  });
  return { liveSide, side, stickyUpdating, cover };
}

function runNegativePlacementProbe(
  probe: ProbeKind,
  legacyField: (typeof LEGACY_FIELDS)[number],
): boolean {
  try {
    if (probe === "legacy-field") {
      const legacy = {
        slot: "stage" as UiSlot,
        input: EmptySchema,
        output: EmptySchema,
        [legacyField]: true,
      };
      surfacePlacement(
        legacy as Parameters<typeof surfacePlacement>[0],
        `probe:${legacyField}`,
      );
      return false;
    }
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
    if (probe === "invalid-slot") {
      surfacePlacement(
        {
          slot: "legacy-sheet" as UiSlot,
          input: EmptySchema,
          output: EmptySchema,
        },
        "probe:invalid-slot",
      );
      return false;
    }
    surfacePlacement(
      {
        slot: "stage",
        persistence: "session" as PersistenceMode,
        input: EmptySchema,
        output: EmptySchema,
      },
      "probe:invalid-persistence",
    );
    return false;
  } catch {
    return true;
  }
}

const layoutHost = host<LayoutApp, LayoutAction, { ok: true }, LayoutSnapshot>({
  open() {
    return {
      nextSurfaceId: 1,
      nextRevision: 1,
      space: null,
      liveNode: null,
      stickyState: null,
      stickyCache: null,
      working: false,
      stickyFeedbackKey: null,
      projectOpen: false,
      paneShown: null,
      writingInProject: false,
      choice: NO_CHOICE,
      prevSideKey: null,
      lastOutcome: "none",
      latestRevisionByKey: new Map(),
      negativeProbesRun: 0,
      negativeProbesThrew: 0,
      railChecksRun: 0,
      railKeysValid: true,
    };
  },

  act(app, action) {
    if (action.kind === "open-surface") {
      const placement = surfacePlacement(
        {
          slot: action.slot,
          persistence: action.persistence,
          opensOverProject: action.opensOverProject,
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
      app.space = {
        key,
        title: `${placement.slot} (${placement.persistence})`,
        place,
        persistence: placement.persistence,
        shows: action.shows,
        opensOverProject: placement.opensOverProject,
      };
      if (action.withResolvedProps) {
        const rev = app.nextRevision++;
        app.liveNode = { key, revision: rev, resolved: true };
        app.latestRevisionByKey.set(key, rev);
      } else {
        app.liveNode = null;
      }
      app.working = false;
      app.stickyFeedbackKey = null;
      app.lastOutcome = "none";
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "resolve-props") {
      if (app.space !== null) {
        const rev = app.nextRevision++;
        app.liveNode = { key: app.space.key, revision: rev, resolved: true };
        app.latestRevisionByKey.set(app.space.key, rev);
      }
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "send-feedback") {
      if (
        app.space !== null &&
        app.space.place === "page" &&
        app.space.persistence === "sticky"
      ) {
        // Model the real async render gap: answer accepted clears space and sets sending=false
        // before the next server reload flips thinking=true.
        app.stickyFeedbackKey = app.space.key;
        app.working = false;
        app.space = null;
        app.liveNode = null;
        app.lastOutcome = "feedback";
      }
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "start-working") {
      app.working = true;
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "finish-turn") {
      app.working = false;
      if (action.outcome === "approve" || action.outcome === "cancel") {
        app.stickyFeedbackKey = null;
        app.space = null;
        app.liveNode = null;
      }
      app.lastOutcome = action.outcome;
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "open-project-tab") {
      const { side } = syncDerived(app);
      app.projectOpen = true;
      app.paneShown = action.tab;
      app.writingInProject = action.writing;
      if (side !== null) {
        app.choice = choiceOnTab(app.choice, side, action.tab);
      }
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "close-project") {
      app.projectOpen = false;
      app.paneShown = null;
      app.writingInProject = false;
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "open-space") {
      if (app.choice.kind !== "opened") {
        app.choice = { kind: "opened" };
      }
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "explicit-close") {
      const { side, cover } = syncDerived(app);
      app.stickyState = null;
      app.stickyFeedbackKey = null;
      if (app.space !== null) {
        app.space = null;
        app.liveNode = null;
      }
      if (side !== null) {
        app.choice = { kind: "closed", key: side.key };
      }
      if (cover.kind === "space" && cover.over === "tab") {
        app.projectOpen = false;
        app.paneShown = null;
        app.writingInProject = false;
      }
      app.lastOutcome = "close";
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
    if (runNegativePlacementProbe(action.probe, action.legacyField)) {
      app.negativeProbesThrew += 1;
    }
    return { ok: true };
  },

  observe(app) {
    const { side, stickyUpdating, cover } = syncDerived(app);
    const cacheKey = app.stickyCache?.key ?? null;
    return {
      liveSpaceKey: app.space?.key ?? null,
      livePlace: app.space?.place ?? null,
      livePersistence: app.space?.persistence ?? null,
      stickySideKey: app.stickyState?.side.key ?? null,
      observedWorking: app.stickyState?.observedWorking ?? false,
      stickyUpdating,
      stickyCacheKey: cacheKey,
      stickyCacheRevision: app.stickyCache?.node.revision ?? null,
      expectedLatestRevision:
        cacheKey === null
          ? null
          : (app.latestRevisionByKey.get(cacheKey) ?? null),
      sideKey: side?.key ?? null,
      working: app.working,
      stickyFeedbackKey: app.stickyFeedbackKey,
      projectOpen: app.projectOpen,
      paneShown: app.paneShown,
      choice: app.choice,
      cover,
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
    "Verifies 7-slot surfacePlacement, sticky feedback lifecycle, sticky cache freshness, overlay cover transitions, and rail storage keys.",
  maxSteps: 36,
  hosts: { layout: layoutHost },

  choices(w) {
    const snap = w.snapshots.layout;
    const out: Choice<LayoutAction>[] = [
      generated(
        "open-surface",
        g.object({
          kind: "open-surface" as const,
          slot: g.element(UI_SLOTS),
          persistence: g.element(PERSISTENCE_MODES),
          shows: g.option(g.element(TABS)),
          opensOverProject: g.bool(),
          withResolvedProps: g.bool(),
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
        2,
      ),
      generated(
        "probe-invalid-placement",
        g.object({
          kind: "probe-invalid-placement" as const,
          probe: g.element<ProbeKind>([
            "legacy-field",
            "state-and-decision",
            "entries-without-state",
            "invalid-slot",
            "invalid-persistence",
          ]),
          legacyField: g.element(LEGACY_FIELDS),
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

    if (snap.liveSpaceKey !== null) {
      out.push(choice({ kind: "resolve-props" as const }, 4));
      if (snap.livePlace === "page" && snap.livePersistence === "sticky") {
        out.push(choice({ kind: "send-feedback" as const }, 4));
      }
    }

    if (!snap.working && snap.stickyUpdating) {
      out.push(choice({ kind: "start-working" as const }, 5));
    }

    if (snap.liveSpaceKey !== null) {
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
    }

    if (snap.working) {
      out.push(
        choice({ kind: "finish-turn" as const, outcome: "complete" }, 4),
      );
    }

    if (
      snap.working ||
      snap.liveSpaceKey !== null ||
      snap.stickySideKey !== null
    ) {
      out.push(choice({ kind: "explicit-close" as const }, 2));
    }

    if (snap.sideKey !== null) {
      out.push(choice({ kind: "open-space" as const }, 2));
    }

    if (snap.projectOpen) {
      out.push(choice({ kind: "close-project" as const }, 2));
    }

    return out;
  },

  act(w, action) {
    w.hosts.layout.send(action);
  },

  check(w) {
    const snap = w.snapshots.layout;

    // 1. Sticky surface stays open during stickyUpdating ONLY with a matching feedback key,
    // either in the async gap before working flips true or while working is true.
    if (snap.stickyUpdating) {
      assert(
        snap.stickyFeedbackKey !== null &&
          snap.stickyFeedbackKey === snap.stickySideKey &&
          (snap.working || !snap.observedWorking),
        "sticky-only-during-active-feedback",
        "Sticky surface stayed open without active matching feedback or after working completed",
      );
    }

    // 2. Approval, cancel, or turn completion (working=false after observing working=true)
    // never leaves a sticky surface open.
    if (
      !snap.working &&
      snap.liveSpaceKey === null &&
      (snap.observedWorking ||
        snap.lastOutcome === "approve" ||
        snap.lastOutcome === "cancel" ||
        snap.lastOutcome === "complete")
    ) {
      assert(
        snap.stickySideKey === null &&
          !snap.stickyUpdating &&
          snap.stickyCacheKey === null &&
          snap.stickyFeedbackKey === null,
        "sticky-cleared-when-not-working",
        `Sticky surface lingered after ${snap.lastOutcome} while working=false`,
      );
    }

    // 2b. Immediately after feedback submission (async gap: space=null, working=false),
    // sticky surface MUST stay open rather than dropping before reload sets thinking=true.
    if (
      snap.lastOutcome === "feedback" &&
      snap.liveSpaceKey === null &&
      !snap.working
    ) {
      assert(
        snap.stickyUpdating &&
          snap.stickySideKey !== null &&
          snap.stickySideKey === snap.stickyFeedbackKey,
        "sticky-survives-async-feedback-gap",
        "Sticky surface dropped during the async gap between feedback acceptance and working=true",
      );
    }

    // 3. Explicit close clears sticky surface and sticky cache cleanly.
    if (snap.lastOutcome === "close") {
      assert(
        snap.stickySideKey === null &&
          snap.stickyCacheKey === null &&
          !snap.stickyUpdating,
        "explicit-close-clears-sticky",
        "Explicit close left sticky surface or cache populated",
      );
    }

    // 4. Sticky cache always holds the latest resolved props revision, never reverting to stale props.
    if (snap.stickyCacheKey !== null) {
      assert(
        snap.stickyCacheRevision !== null &&
          snap.stickyCacheRevision === snap.expectedLatestRevision,
        "sticky-cache-preserves-latest-props",
        `Sticky cache revision ${String(snap.stickyCacheRevision)} diverged from latest ${String(snap.expectedLatestRevision)}`,
      );
    }

    // 5. Overlay cover invariants from coverOf.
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

    // 6. Invalid / legacy v1 surfacePlacement probes always throw.
    assert(
      snap.negativeProbesRun === snap.negativeProbesThrew,
      "invalid-surface-placement-throws",
      `Only ${String(snap.negativeProbesThrew)}/${String(snap.negativeProbesRun)} invalid surfacePlacement probes threw`,
    );

    // 7. Rail storage keys remain prefixed and injective.
    assert(
      snap.railKeysValid,
      "rail-storage-keys-valid",
      "railStorageKey produced an invalid or colliding key",
    );
  },
});
