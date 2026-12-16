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
import {
  choiceOnGone,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type Cover,
  type RoomSpaceDescriptor,
  type SpaceChoice,
} from "../../apps/web/src/pages/workspace/room/overlay.ts";
import { railStorageKey } from "../../apps/web/src/pages/workspace/sidebar/rail-key.ts";

type ProbeKind =
  | "state-and-decision"
  | "entries-without-state"
  | "invalid-slot";

type LayoutAction =
  | {
      readonly kind: "open-surface";
      readonly slot: UiSlot;
      readonly shows: string | null;
    }
  | { readonly kind: "clear-surface" }
  | {
      readonly kind: "open-project-tab";
      readonly tab: string;
      readonly writing: boolean;
    }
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
  space: RoomSpaceDescriptor | null;
  projectOpen: boolean;
  paneShown: string | null;
  writingInProject: boolean;
  choice: SpaceChoice;
  prevSideKey: string | null;
  negativeProbesRun: number;
  negativeProbesThrew: number;
  railChecksRun: number;
  railKeysValid: boolean;
};

type LayoutSnapshot = {
  readonly liveSpaceKey: string | null;
  readonly livePlace: RoomSpaceDescriptor["place"] | null;
  readonly sideKey: string | null;
  readonly projectOpen: boolean;
  readonly paneShown: string | null;
  readonly choice: SpaceChoice;
  readonly cover: Cover;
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

const TABS = ["design", "layout", "publish", "plan"] as const;

function syncDerived(app: LayoutApp) {
  const side = app.space?.place === "page" ? app.space : null;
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
  return { side, cover };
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

const layoutHost = host<LayoutApp, LayoutAction, { ok: true }, LayoutSnapshot>({
  open() {
    return {
      nextSurfaceId: 1,
      space: null,
      projectOpen: false,
      paneShown: null,
      writingInProject: false,
      choice: NO_CHOICE,
      prevSideKey: null,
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
        title: placement.slot,
        place,
        shows: action.shows,
      };
      syncDerived(app);
      return { ok: true };
    }

    if (action.kind === "clear-surface") {
      app.space = null;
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

    if (action.kind === "close-sheet") {
      const { side, cover } = syncDerived(app);
      if (side !== null) {
        app.choice = { kind: "closed", key: side.key };
      }
      if (cover.kind === "space" && cover.over === "tab") {
        app.projectOpen = false;
        app.paneShown = null;
        app.writingInProject = false;
      }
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
    const { side, cover } = syncDerived(app);
    return {
      liveSpaceKey: app.space?.key ?? null,
      livePlace: app.space?.place ?? null,
      sideKey: side?.key ?? null,
      projectOpen: app.projectOpen,
      paneShown: app.paneShown,
      choice: app.choice,
      cover,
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
    "Verifies 7-slot surfacePlacement, overlay cover transitions, and rail storage keys.",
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
          shows: g.option(g.element(TABS)),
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

    if (snap.liveSpaceKey !== null) {
      out.push(choice({ kind: "clear-surface" as const }, 3));
    }

    if (snap.sideKey !== null) {
      out.push(choice({ kind: "close-sheet" as const }, 3));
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

    // 1. Overlay cover invariants from coverOf.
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

    // 2. Invalid surfacePlacement probes always throw.
    assert(
      snap.negativeProbesRun === snap.negativeProbesThrew,
      "invalid-surface-placement-throws",
      `Only ${String(snap.negativeProbesThrew)}/${String(snap.negativeProbesRun)} invalid surfacePlacement probes threw`,
    );

    // 3. Rail storage keys remain prefixed and injective.
    assert(
      snap.railKeysValid,
      "rail-storage-keys-valid",
      "railStorageKey produced an invalid or colliding key",
    );
  },
});
