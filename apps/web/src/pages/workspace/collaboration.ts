export type DocumentApproval = {
  approvalId: string;
  /** The approved document and its version, as the server names it. */
  title?: string;
  /** When it was approved, in ms; its card sits there in the thread. */
  at?: number;
};

export type NamedDocument = {
  readonly id: string;
  readonly title: string;
};

export type ProseSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "document"; readonly id: string; readonly title: string };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Split prose so each known document title can be its own control. */
export function proseSegments(
  text: string,
  documents: readonly NamedDocument[],
): readonly ProseSegment[] {
  const named = documents
    .filter((document) => document.title.trim().length >= 3)
    .sort((left, right) => right.title.length - left.title.length);
  if (named.length === 0 || text.length === 0) return [{ kind: "text", text }];
  const segments: ProseSegment[] = [];
  let index = 0;
  while (index < text.length) {
    let found:
      | { start: number; end: number; id: string; title: string }
      | undefined;
    const rest = text.slice(index);
    for (const document of named) {
      const match = new RegExp(
        `\\b${escapeRegExp(document.title)}\\b`,
        "i",
      ).exec(rest);
      if (match === null || match.index === undefined) continue;
      const start = index + match.index;
      const end = start + match[0].length;
      if (
        found === undefined ||
        start < found.start ||
        (start === found.start && end > found.end)
      ) {
        found = { start, end, id: document.id, title: match[0] };
      }
    }
    if (found === undefined) {
      segments.push({ kind: "text", text: text.slice(index) });
      break;
    }
    if (found.start > index)
      segments.push({ kind: "text", text: text.slice(index, found.start) });
    segments.push({ kind: "document", id: found.id, title: found.title });
    index = found.end;
  }
  return segments;
}
