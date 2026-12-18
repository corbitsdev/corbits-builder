export const INS = "\u0001";
export const DEL = "\u0002";
export const END = "\u0003";

export const DOCUMENT_LINK = "document:";

export const MARKS = new RegExp(`[${INS}${DEL}${END}]`, "g");

export type Block =
  | { kind: "heading"; level: 2 | 3 | 4; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "rule" };

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function readFencedCode(
  lines: readonly string[],
  start: number,
): { block: Block; nextIndex: number } {
  const body: string[] = [];
  let index = start + 1;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined || /^\s*```/.test(line)) break;
    body.push(line);
    index += 1;
  }
  return { block: { kind: "code", text: body.join("\n") }, nextIndex: index };
}

function readTable(
  lines: readonly string[],
  start: number,
): { block: Block; nextIndex: number } {
  const head = cells(lines[start] ?? "");
  const rows: string[][] = [];
  let index = start + 2;
  while (index < lines.length) {
    const row = lines[index];
    if (row === undefined || !TABLE_ROW.test(row)) break;
    rows.push(cells(row));
    index += 1;
  }
  return {
    block: { kind: "table", head, rows },
    nextIndex: index - 1,
  };
}

function singleLineBlock(line: string): Block | null {
  if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return { kind: "rule" };
  const heading = /^(#{1,6})\s+(.*)$/.exec(line);
  if (heading && heading[1] !== undefined && heading[2] !== undefined) {
    // A draft's own `#` is a section within the page, never the page's title,
    // so the scale starts at h2 and stops at h4.
    const level = Math.min(4, Math.max(2, heading[1].length + 1)) as 2 | 3 | 4;
    return { kind: "heading", level, text: heading[2].trim() };
  }
  const quote = /^\s*>\s?(.*)$/.exec(line);
  if (quote && quote[1] !== undefined) return { kind: "quote", text: quote[1] };
  return null;
}

export function parse(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    blocks.push({ kind: "list", ...list });
    list = null;
  };
  const flush = () => {
    flushParagraph();
    flushList();
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    if (/^\s*```/.test(line)) {
      flush();
      const fenced = readFencedCode(lines, index);
      blocks.push(fenced.block);
      index = fenced.nextIndex;
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_DELIMITER.test(lines[index + 1] ?? "")) {
      flush();
      const table = readTable(lines, index);
      blocks.push(table.block);
      index = table.nextIndex;
      continue;
    }
    const standalone = singleLineBlock(line);
    if (standalone) {
      flush();
      blocks.push(standalone);
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      const ordered = numbered !== null;
      const item = bullet ? (bullet[1] ?? "") : (numbered?.[2] ?? "");
      if (list && list.ordered === ordered) list.items.push(item);
      else {
        flushList();
        // A model separates numbered items with blank lines or nested bullets,
        // which splits the list; its own numbers keep the count going.
        list = {
          ordered,
          start: numbered ? Number(numbered[1]) : 1,
          items: [item],
        };
      }
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }

  flush();
  return blocks;
}

/**
 * Each heading's anchor, from its words, as `section-<words>`; a repeated heading counts up, so
 * every anchor names one section.
 */
export function anchors(blocks: readonly Block[]): (string | undefined)[] {
  const seen = new Map<string, number>();
  return blocks.map((block) => {
    if (block.kind !== "heading") return undefined;
    const words = block.text
      .replace(MARKS, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
    const anchor = `section-${words}`;
    const count = (seen.get(anchor) ?? 0) + 1;
    seen.set(anchor, count);
    return count === 1 ? anchor : `${anchor}-${count}`;
  });
}
