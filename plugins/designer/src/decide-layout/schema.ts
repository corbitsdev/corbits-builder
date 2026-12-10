import { type } from "arktype";
import { Comments } from "@corbits-builder/plugin-ui/comments";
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
 * A list is `compared` when people find, sort, filter or compare its records. It is not compared
 * when people browse or act on one record at a time.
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

export const RecordsLayout = type("'table' | 'cards'");
export type RecordsLayout = typeof RecordsLayout.infer;

/** The look screen reads the same limit. */
export const MAX_WORDS_LENGTH = 4000;

export const NOTE_SEPARATOR = "\n";

export const Words = type.string
  .atLeastLength(1)
  .atMostLength(MAX_WORDS_LENGTH);
// A question takes any number of comments, so no length holds every one whole. The mockups read
// the details as a text value, which has no limit either.
const Note = type.string.atLeastLength(1);

// Builder reads the outline from the project, so the coordinator passes nothing.
export const Input = type({ "+": "reject" });

// The host reads a draft back through this schema, so it admits `step`, `notes` and `comments`. No
// answer carries them: a comment reaches the answer as a line of its question's note.
// A removed pick saves as "" so a reload keeps it removed. An answer refuses "" as too short, and
// the host still keeps it as a draft.
export const Output = type({
  "+": "reject",
  "navigation?": LofiNavigation.or("''"),
  "records?": RecordsLayout.or("''"),
  "details?": Note,
  "step?": "'navigation' | 'records'",
  "notes?": { "+": "reject", "navigation?": Note, "records?": Note },
  "comments?": { "+": "reject", "navigation?": Comments, "records?": Comments },
}).narrow((output, ctx) => {
  if (output.navigation === "" || output.records === "")
    return ctx.reject({ code: "minLength", rule: 1 });
  return (
    output.navigation !== undefined ||
    output.records !== undefined ||
    ctx.mustBe("a navigation or a records layout")
  );
});
