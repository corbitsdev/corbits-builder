const HEADING = /^#{1,6}\s/;
const H1_HEADING = /^#\s/;
const H2_HEADING = /^##\s/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizedLines(content: string): string[] {
  return content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
}

function stripFrontmatterLines(lines: readonly string[]): readonly string[] {
  if (lines[0] !== "---") return lines;
  const close = lines.indexOf("---", 1);
  return close === -1 ? lines : lines.slice(close + 1);
}

/** Normalizes line endings to LF and strips an optional leading YAML frontmatter block. */
export function stripFrontmatter(content: string): string {
  return stripFrontmatterLines(normalizedLines(content)).join("\n");
}

/** The text under a filed document's `## <title>` heading, as written, or undefined when it has none. */
export function documentSection(
  content: string,
  title: string,
): string | undefined {
  const opens = new RegExp(`^##\\s+${escapeRegExp(title)}(?:\\s*:)?$`, "i");
  const lines = stripFrontmatterLines(normalizedLines(content));
  const start = lines.findIndex((line) => opens.test(line.trimEnd()));
  if (start === -1) return undefined;
  const after = lines.slice(start + 1);
  const end = after.findIndex((line) => HEADING.test(line));
  const section = after
    .slice(0, end === -1 ? after.length : end)
    .join("\n")
    .trim();
  return section === "" ? undefined : section;
}

/** The `## In short` section a filed document opens with, as written, or undefined when it has none. */
export function inShort(content: string): string | undefined {
  return documentSection(content, "In short");
}

/**
 * The opening body of a Markdown document: strips optional YAML frontmatter and a leading
 * `# Title`, then returns the opening non-empty block before the next heading or the body
 * under the first `## ` heading.
 */
export function firstSection(content: string): string | undefined {
  const lines = stripFrontmatterLines(normalizedLines(content));
  let start = 0;
  while (start < lines.length && lines[start]!.trim() === "") start += 1;
  if (start < lines.length && H1_HEADING.test(lines[start]!)) {
    start += 1;
    while (start < lines.length && lines[start]!.trim() === "") start += 1;
  }
  if (start >= lines.length) return undefined;

  if (!HEADING.test(lines[start]!)) {
    let end = start;
    while (end < lines.length && !HEADING.test(lines[end]!)) end += 1;
    const opening = lines.slice(start, end).join("\n").trim();
    if (opening !== "") return opening;
  }

  for (let i = start; i < lines.length; i += 1) {
    if (!H2_HEADING.test(lines[i]!)) continue;
    let end = i + 1;
    while (end < lines.length && !HEADING.test(lines[end]!)) end += 1;
    const section = lines
      .slice(i + 1, end)
      .join("\n")
      .trim();
    if (section !== "") return section;
    i = end - 1;
  }
  return undefined;
}
