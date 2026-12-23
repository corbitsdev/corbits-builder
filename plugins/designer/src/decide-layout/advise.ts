import type { LofiNavigation } from "./lofi-kit/navigation.types.ts";
import type { Outline, RecordsLayout } from "./schema.ts";

// One section has no navigation to choose.
const ASK_NAVIGATION_FROM = 2;

// A list of one field reads the same as a table or as cards.
const ASK_RECORDS_FROM = 2;

// Must agree with the themes' `.app:has(.app-nav > :nth-child(4)) .app-nav` sidebar rule.
// Otherwise the mockup draws a layout other than the one recommended.
const SIDEBAR_FROM = 4;

export type NavigationReason = "nestedPages" | "fewSections" | "manySections";

export type RecordsReason = "compared" | "browsed" | "evenGrid";

export type Recommended<Id extends string, Reason extends string> = {
  readonly id: Id;
  readonly reason: Reason;
};

/** `null` means the question is not worth asking. */
export type Advice = {
  readonly navigation: Recommended<LofiNavigation, NavigationReason> | null;
  readonly unpickedNavigation: LofiNavigation;
  readonly records: Recommended<RecordsLayout, RecordsReason> | null;
};

// The outline may repeat a name with other spacing or case. The first one stays.
function distinct<Item>(
  items: readonly Item[],
  nameOf: (item: Item) => string,
) {
  const kept = new Map<string, Item>();
  for (const item of items) {
    const name = nameOf(item).trim().toLowerCase();
    if (!kept.has(name)) kept.set(name, item);
  }
  return [...kept.values()];
}

// On a phone, published guidance puts a few destinations in a bottom bar, which neither option is.
function adviseNavigation({
  mostlyOn,
  sections,
}: Outline): Advice["navigation"] {
  const kept = distinct(sections, (section) => section.name);
  if (kept.length < ASK_NAVIGATION_FROM) return null;
  if (mostlyOn === "phone") return null;
  if (kept.some((section) => section.pages.length > 0))
    return { id: "sidebar", reason: "nestedPages" };
  if (kept.length >= SIDEBAR_FROM)
    return { id: "sidebar", reason: "manySections" };
  return { id: "top-bar", reason: "fewSections" };
}

function unpickedNavigation({ sections }: Outline): LofiNavigation {
  if (distinct(sections, (section) => section.name).length >= SIDEBAR_FROM)
    return "sidebar";
  return "top-bar";
}

// One compare view among browsed lists does not make every list in the app a table.
function adviseRecords(
  { lists }: Outline,
  askedForGrid: boolean,
): Advice["records"] {
  const shown = distinct(lists, (list) => list.name).filter(
    (list) =>
      distinct(list.fields, (field) => field).length >= ASK_RECORDS_FROM,
  );
  if (shown.length === 0) return null;
  if (askedForGrid) return { id: "cards", reason: "evenGrid" };
  const compared = shown.filter((list) => list.compared).length;
  if (compared * 2 > shown.length) return { id: "table", reason: "compared" };
  return { id: "cards", reason: "browsed" };
}

export function advise(outline: Outline, askedForGrid = false): Advice {
  return {
    navigation: adviseNavigation(outline),
    unpickedNavigation: unpickedNavigation(outline),
    records: adviseRecords(outline, askedForGrid),
  };
}
