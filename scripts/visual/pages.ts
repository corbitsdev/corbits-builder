import { join } from "node:path";

// A page is a route-level component: the shell renders it as a whole screen. `scene` is the
// story that renders the whole page, or null when no story does (a story of one panel of a
// page does not cover the page).
export type Page = { component: string; scene: string | null };
export type Pages = Record<string, Page>;

export async function loadPages(): Promise<Pages> {
  return Bun.file(join(import.meta.dir, "pages.json")).json();
}

// Problems with the page list: a page without a component or a scene claimed by two pages.
// With `storyIds`, also a scene that is not a story. With `exists`, a component file that is
// not in the tree.
export function pageProblems(
  pages: Pages,
  options: { storyIds?: Set<string>; exists?: (file: string) => boolean } = {},
) {
  const problems: string[] = [];
  const owner = new Map<string, string>();
  for (const [name, page] of Object.entries(pages)) {
    if (!page.component) problems.push(`Page ${name} has no component`);
    else if (options.exists && !options.exists(page.component))
      problems.push(
        `Page ${name} component ${page.component} is not in the tree`,
      );
    if (page.scene === null) continue;
    if (options.storyIds && !options.storyIds.has(page.scene))
      problems.push(`Page ${name} scene ${page.scene} is not a story`);
    const other = owner.get(page.scene);
    if (other)
      problems.push(`Pages ${other} and ${name} share scene ${page.scene}`);
    else owner.set(page.scene, name);
  }
  return problems;
}

// The page names the shell can render, read from the `ShellPage` type so a new page without an
// entry in pages.json is caught.
export function shellPageNames(shellPagesSource: string) {
  const start = shellPagesSource.indexOf("export type ShellPage =");
  if (start < 0) return [];
  const end = shellPagesSource.indexOf("\nexport ", start + 1);
  const type = shellPagesSource.slice(start, end < 0 ? undefined : end);
  return [...type.matchAll(/name: "(\w+)"/g)].map((m) => m[1]);
}
