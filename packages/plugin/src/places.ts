import type { Type } from "arktype";
import {
  ENTRY_PLACES,
  ScreenPlace,
  type EntryPlace,
  type ScreenStatus,
} from "@corbits-builder/schemas/project";

// The names of Out's fields that hold a Value, so a decision naming any other fails the type check.
type FieldOf<Out, Value> = {
  [Name in keyof Out]-?: NonNullable<Out[Name]> extends Value ? Name : never;
}[keyof Out] &
  string;

// A screen whose answer accepts what it shows or sends it back with the person's feedback. The host
// draws every control that answers it: accept while nothing is pending and nothing is typed, else the
// prompt box's own Send, with accepting kept behind a confirmation. accept is what accepting is
// called. sendBack, where feedback goes back as the screen's output, names the output's field the
// typed note goes in, the field holding the pending items, and what one and several of them are
// called; without it, what the person types answers in their own words. offer is what accepting and
// sending back answer now, from what the host holds alone, so the host draws accept without the view;
// undefined while there is nothing to accept.
export type Decision<In, Out, Prepared, Resources> = {
  accept: string;
  sendBack?: {
    note: FieldOf<Out, string>;
    items: FieldOf<Out, readonly unknown[]>;
    one: string;
    many: string;
  };
  // From what the host holds while the screen waits: the checked input, what was prepared from it,
  // what the interface supplies under the manifest's host, and what the person has chosen so far.
  offer: (held: {
    input: In;
    data: Prepared;
    resources: Resources;
    draft: Partial<Out>;
  }) => Offer<Out> | undefined;
};

// What a screen with a decision offers now: the answer accepting gives, or why it cannot be accepted
// yet; and, where its decision sends back as output, that output with the pending items and no note.
export type Offer<Output> = {
  accept: { output: Output } | { unavailable: string };
  sendBack?: Output;
};

// A line saying where a screen shown on its own stands, from its state, worked out in the hub;
// undefined to show none. Pressing it opens the screen in the main pane.
export type ScreenEntry<Prepared> = {
  status: (state: Prepared) => ScreenStatus | undefined;
};

// What a screen needs at each place of the room it fills; the places share only the host's draft
// and the prepared input. DEV.md says what each place draws.
type PlaceNeeds<In, Out, Prepared, Resources> = Record<
  EntryPlace,
  ScreenEntry<Prepared>
> & {
  // underPromptBox: the view runs to the page's foot with the box floating over it, as a written
  // page does, and pads its own foot by --box-height; otherwise the page ends above the box, as a
  // view filled edge to edge, such as a mockup, needs.
  "main-pane": { underPromptBox?: boolean };
  "prompt-box": {
    size: "sm" | "md";
    reply?: string;
    decision?: Decision<In, Out, Prepared, Resources>;
  };
};

export type ScreenPlaces<In, Out, Prepared, Resources> = {
  [Place in ScreenPlace]?: PlaceNeeds<In, Out, Prepared, Resources>[Place];
};

type PlacedScreen<In, Out, Prepared, Resources> = {
  places?: ScreenPlaces<
    Type<In>["infer"],
    Type<Out>["infer"],
    Prepared,
    Resources
  >;
  state?: (...args: never[]) => Prepared | undefined;
  shows?: string;
  input: Type<In>;
  output: Type<Out>;
  describe: { says?: object };
};

/** One entry place that shows where a screen stands and opens it in the main pane. */
export type PlacedEntry<Prepared> = {
  place: EntryPlace;
  status: ScreenEntry<Prepared>["status"];
};

/** What a screen puts in the prompt box, when it fills it. */
export type PromptBoxPlacement<In, Out, Prepared, Resources> = NonNullable<
  ScreenPlaces<In, Out, Prepared, Resources>["prompt-box"]
>;

/**
 * Where a screen is drawn in the room: whether it fills the main pane, what it puts in the prompt
 * box (if anything), and the entry places that open it.
 */
export type ScreenPlacement<In, Out, Prepared, Resources> = {
  mainPane: boolean;
  /** Whether the main pane's view runs under the prompt box rather than ending above it. */
  underPromptBox: boolean;
  promptBox: PromptBoxPlacement<In, Out, Prepared, Resources> | null;
  entries: readonly PlacedEntry<Prepared>[];
};

/** The places a screen declares, or a card in the prompt box by default. */
export const placesOf = <In, Out, Prepared, Resources>(
  screen: PlacedScreen<In, Out, Prepared, Resources>,
): ScreenPlaces<Type<In>["infer"], Type<Out>["infer"], Prepared, Resources> =>
  screen.places ?? { "prompt-box": { size: "md" } };

/** Where a valid screen is drawn in the room, derived once from its declared places. */
export function screenPlacement<In, Out, Prepared, Resources>(
  screen: PlacedScreen<In, Out, Prepared, Resources>,
): ScreenPlacement<Type<In>["infer"], Type<Out>["infer"], Prepared, Resources> {
  const places = placesOf(screen);
  return {
    mainPane: places["main-pane"] !== undefined,
    underPromptBox: places["main-pane"]?.underPromptBox === true,
    promptBox: places["prompt-box"] ?? null,
    entries: ENTRY_PLACES.flatMap((place) => {
      const status = places[place]?.status;
      return status === undefined ? [] : [{ place, status }];
    }),
  };
}

/**
 * Validates where a screen places itself and returns its normalized placement; throws for any
 * placing the room cannot draw or any field from the contract before places.
 */
export function placeScreen<In, Out, Prepared, Resources>(
  name: string,
  screen: PlacedScreen<In, Out, Prepared, Resources>,
): ScreenPlacement<Type<In>["infer"], Type<Out>["infer"], Prepared, Resources> {
  // Each part of the contract before places, which would otherwise install with nothing shown.
  for (const part of ["render", "status", "decision"])
    if (part in screen)
      throw new Error(`${name}'s definition ${part} now goes under places`);
  if (screen.describe.says !== undefined && "reply" in screen.describe.says)
    throw new Error(
      `${name}'s definition says.reply is now the prompt-box's reply under places`,
    );
  const places = placesOf(screen);
  const stray = Object.keys(places).find((place) => !ScreenPlace.allows(place));
  if (stray !== undefined)
    throw new Error(
      `${name}'s definition places ${stray}, which is not a place in the room`,
    );
  if (Object.keys(places).length === 0)
    throw new Error(
      `${name}'s definition places the screen nowhere; leave places out for a card in the prompt box`,
    );
  const box = places["prompt-box"];
  if (box === undefined && screen.state === undefined)
    throw new Error(
      `${name}'s definition asks a question, which waits in the prompt box, but places none there`,
    );
  if (box?.size === "sm" && places["main-pane"] === undefined)
    throw new Error(
      `${name}'s definition draws only a decision in the prompt box, so its view needs a main-pane`,
    );
  if (box?.size === "sm" && screen.state !== undefined)
    throw new Error(
      `${name}'s definition prompt-box size sm draws a question's decision, which a screen with a state never asks`,
    );
  if (box !== undefined && box.size !== "sm" && box.size !== "md")
    throw new Error(`${name}'s definition prompt-box size must be sm or md`);
  if (box?.size === "md" && places["main-pane"] !== undefined)
    throw new Error(
      `${name}'s definition draws its view in the main pane and as a card in the prompt box`,
    );
  if (box?.decision !== undefined && typeof box.decision.offer !== "function")
    throw new Error(`${name}'s definition decision offer must be a function`);
  const under = places["main-pane"]?.underPromptBox;
  if (under !== undefined && typeof under !== "boolean")
    throw new Error(
      `${name}'s definition main-pane underPromptBox must be true or false`,
    );
  const entries = ENTRY_PLACES.flatMap((place) => {
    const status = places[place]?.status;
    if (status === undefined) return [];
    if (screen.state === undefined || places["main-pane"] === undefined)
      throw new Error(
        `${name}'s definition ${place} opens a screen shown on its own, so it needs a state and a main-pane`,
      );
    return [{ place, status }];
  });
  return {
    mainPane: places["main-pane"] !== undefined,
    underPromptBox: under === true,
    promptBox: box ?? null,
    entries,
  };
}
