import { type, type Type } from "arktype";
import type { SurfaceStatus } from "@corbits-builder/schemas/project";

/** Seven semantic UI slots that plugins target instead of pixel coordinates. */
export const UiSlot = type(
  "'inline' | 'composer' | 'corner' | 'rail' | 'stage' | 'canvas' | 'modal'",
);
export type UiSlot = typeof UiSlot.infer;

/** A surface whose answer accepts what it shows. */
export type Decision<In, Out, Prepared, Resources> = {
  accept: string;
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
  mainPane: boolean;
  /**
   * The room also lists the surface at its top right, by its status or else its name, as a button
   * that opens it: a corner surface, besides its row in the project sidebar.
   */
  topRight: boolean;
  promptBox: PromptBoxPlacement<In, Out, Prepared, Resources> | null;
};

type SlottedSurface<In, Out, Prepared, Resources> = {
  slot: UiSlot;
  reply?: string;
  decision?: Decision<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  >;
  status?: (state: Prepared) => SurfaceStatus | undefined;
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

/**
 * Refuses a slot the host does not know, and a status or decision the surface's state or slot rules
 * out: a status shows only where the room lists a stateful surface, which is the main pane.
 */
function checkSurfacePlacement<In, Out, Prepared, Resources>(
  surface: SlottedSurface<In, Out, Prepared, Resources>,
  name = "surface",
): void {
  if (!UiSlot.allows(surface.slot)) {
    throw new Error(`${name} must declare a valid v2 slot`);
  }
  const hasState = surface.state !== undefined;
  if (hasState && surface.decision !== undefined) {
    throw new Error(
      `${name} declares both state and decision; stateful surfaces cannot declare a question decision`,
    );
  }
  if (surface.status !== undefined && !hasState) {
    throw new Error(
      `${name} declares a status without state; only a stateful surface has a status`,
    );
  }
  if (surface.status !== undefined && !PANE_SLOTS.has(surface.slot)) {
    throw new Error(
      `${name} declares a status in the ${surface.slot} slot; only a main-pane surface (${[...PANE_SLOTS].join(", ")}) shows one`,
    );
  }
  if (
    surface.decision !== undefined &&
    typeof surface.decision.offer !== "function"
  ) {
    throw new Error(`${name} decision.offer must be a function`);
  }
}

/** Validates a surface's semantic slot and derives its room placement; refuses one it rules out. */
export function surfacePlacement<In, Out, Prepared, Resources>(
  surface: SlottedSurface<In, Out, Prepared, Resources>,
  name = "surface",
): SurfacePlacement<
  Type<In>["infer"],
  Type<Out>["infer"],
  Prepared,
  Resources
> {
  checkSurfacePlacement(surface, name);
  const { slot } = surface;
  const mainPane = PANE_SLOTS.has(slot);
  const promptBox: PromptBoxPlacement<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  > | null =
    surface.state !== undefined ||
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
    mainPane,
    topRight: slot === "corner",
    promptBox,
  };
}
