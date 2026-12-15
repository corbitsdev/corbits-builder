import { type, type Type } from "arktype";
import {
  ENTRY_PLACES,
  type EntryPlace,
  type ScreenStatus,
} from "@corbits-builder/schemas/project";

/** Seven semantic UI slots that plugins target instead of pixel coordinates. */
export const UiSlot = type(
  "'inline' | 'composer' | 'corner' | 'rail' | 'stage' | 'canvas' | 'modal'",
);
export type UiSlot = typeof UiSlot.infer;

/**
 * How long a surface stays open across turns:
 * - turn: closes once the person answers (OAuth sign-in, destructive confirmation)
 * - sticky: stays open after feedback, shows an updating banner, and refreshes in place
 * - pinned: stays in left-sidebar Live Active Tabs across turns and restarts until closed
 */
export const PersistenceMode = type("'turn' | 'sticky' | 'pinned'");
export type PersistenceMode = typeof PersistenceMode.infer;

// Names of Out's fields that hold a Value, so a decision naming any other fails typecheck.
type FieldOf<Out, Value> = {
  [Name in keyof Out]-?: NonNullable<Out[Name]> extends Value ? Name : never;
}[keyof Out] &
  string;

/** A surface whose answer accepts what it shows or sends it back with feedback. */
export type Decision<In, Out, Prepared, Resources> = {
  accept: string;
  sendBack?: {
    note: FieldOf<Out, string>;
    items: FieldOf<Out, readonly unknown[]>;
    one: string;
    many: string;
  };
  offer: (held: {
    input: In;
    data: Prepared;
    resources: Resources;
    draft: Partial<Out>;
  }) => Offer<Out> | undefined;
};

/** What a surface with a decision offers now. */
export type Offer<Output> = {
  accept: { output: Output } | { unavailable: string };
  sendBack?: Output;
};

/** Status line shown in an entry place (sidebar or corner) that opens a stateful surface. */
export type SurfaceEntry<Prepared> = {
  status: (state: Prepared) => ScreenStatus | undefined;
};

/** One entry place that shows where a surface stands and opens it. */
type PlacedEntry<Prepared> = {
  place: EntryPlace;
  status: SurfaceEntry<Prepared>["status"];
};

/** What a surface puts in the prompt composer, when it uses it. */
type PromptBoxPlacement<In, Out, Prepared, Resources> = {
  size: "sm" | "md";
  reply?: string;
  decision?: Decision<In, Out, Prepared, Resources>;
};

/** Normalized room placement derived from a surface's semantic slot declaration. */
type SurfacePlacement<In, Out, Prepared, Resources> = {
  slot: UiSlot;
  persistence: PersistenceMode;
  mainPane: boolean;
  opensOverProject: boolean;
  promptBox: PromptBoxPlacement<In, Out, Prepared, Resources> | null;
  entries: readonly PlacedEntry<Prepared>[];
};

type SlottedSurface<In, Out, Prepared, Resources> = {
  slot: UiSlot;
  persistence?: PersistenceMode;
  opensOverProject?: boolean;
  reply?: string;
  decision?: Decision<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  >;
  entries?: Partial<Record<EntryPlace, SurfaceEntry<Prepared>>>;
  state?: (...args: never[]) => Prepared | undefined;
  input: Type<In>;
  output: Type<Out>;
};

const PANE_SLOTS: ReadonlySet<UiSlot> = new Set([
  "stage",
  "canvas",
  "corner",
  "rail",
]);

const LEGACY_SURFACE_FIELDS = [
  "places",
  "data",
  "cancels",
  "heldBack",
  "shows",
  "render",
  "status",
] as const;

/** Validates a surface's semantic slot and derives its room placement. Fails closed on legacy fields. */
export function surfacePlacement<In, Out, Prepared, Resources>(
  surface: SlottedSurface<In, Out, Prepared, Resources>,
  name = "surface",
): SurfacePlacement<
  Type<In>["infer"],
  Type<Out>["infer"],
  Prepared,
  Resources
> {
  for (const field of LEGACY_SURFACE_FIELDS) {
    if (field in surface) {
      throw new Error(
        `${name} uses removed v1 field "${field}"; migrate to v2 Surface fields`,
      );
    }
  }
  if (!UiSlot.allows(surface.slot)) {
    throw new Error(`${name} must declare a valid v2 slot`);
  }
  if (
    surface.persistence !== undefined &&
    !PersistenceMode.allows(surface.persistence)
  ) {
    throw new Error(
      `${name} declares unknown persistence "${String(surface.persistence)}"`,
    );
  }
  const slot = surface.slot;
  const hasState = surface.state !== undefined;
  const mainPane = PANE_SLOTS.has(slot);
  const entries = ENTRY_PLACES.flatMap((place) => {
    const status = surface.entries?.[place]?.status;
    return status === undefined ? [] : [{ place, status }];
  });

  if (hasState && surface.decision !== undefined) {
    throw new Error(
      `${name} declares both state and decision; stateful surfaces cannot declare a question decision`,
    );
  }
  if (!hasState && entries.length > 0) {
    throw new Error(
      `${name} declares entries without state; only stateful surfaces can populate entry places`,
    );
  }

  if (
    surface.decision !== undefined &&
    typeof surface.decision.offer !== "function"
  ) {
    throw new Error(`${name} decision.offer must be a function`);
  }

  const promptBox: PromptBoxPlacement<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  > | null =
    hasState ||
    (mainPane && surface.reply === undefined && surface.decision === undefined)
      ? null
      : {
          size: mainPane ? "sm" : "md",
          ...(surface.reply !== undefined ? { reply: surface.reply } : {}),
          ...(surface.decision !== undefined
            ? { decision: surface.decision }
            : {}),
        };

  return {
    slot,
    persistence: surface.persistence ?? "turn",
    mainPane,
    opensOverProject: mainPane && surface.opensOverProject === true,
    promptBox,
    entries,
  };
}
