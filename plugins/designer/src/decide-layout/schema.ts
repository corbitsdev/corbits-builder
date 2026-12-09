import { type } from "arktype";
import { LofiNavigation } from "./lofi-kit/navigation.types.ts";

// Caps that refuse a hostile or runaway outline; real requirements stay far below them.
const MAX_FIELDS = 40;
const MAX_LISTS = 20;
const MAX_NAME_LENGTH = 80;
const MAX_PAGES = 20;
const MAX_SECTIONS = 20;

// Trimmed first, so a blank name is refused and "Home" and "Home " count as one.
const Name = type("string.trim").to(
  type.string.atLeastLength(1).atMostLength(MAX_NAME_LENGTH),
);

/**
 * The app's shape, read from its requirements, that decides which layout questions are worth
 * asking. `sections` are the top-level places a person moves between, and a section's `pages` are
 * its own sub-pages. A `list` is a set of records shown together; it is `compared` when people
 * find, sort, filter or compare its records, and not when they browse or act on one at a time.
 */
export const Outline = type({
  "+": "reject",
  mostlyOn: "'phone' | 'computer'",
  sections: type({
    "+": "reject",
    name: Name,
    pages: Name.array().atMostLength(MAX_PAGES),
  })
    .array()
    .atMostLength(MAX_SECTIONS),
  lists: type({
    "+": "reject",
    name: Name,
    fields: Name.array().atMostLength(MAX_FIELDS),
    compared: "boolean",
  })
    .array()
    .atMostLength(MAX_LISTS),
});
export type Outline = typeof Outline.infer;

/** How a list of records is shown. */
export const RecordsLayout = type("'table' | 'cards'");
export type RecordsLayout = typeof RecordsLayout.infer;

// Builder reads the outline from the project, so the coordinator passes nothing.
export const Input = type({ "+": "reject" });

// The layout the person picked for each question the screen asked, and nothing for one it did not.
export const Output = type({
  "+": "reject",
  "navigation?": LofiNavigation,
  "records?": RecordsLayout,
}).narrow(
  (output, ctx) =>
    output.navigation !== undefined ||
    output.records !== undefined ||
    ctx.mustBe("a navigation or a records layout"),
);
