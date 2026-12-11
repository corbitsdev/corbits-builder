import {
  fontSheetsOf,
  overrideCss,
  type DesignNotes,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";

const HEAD_END = /<\/head\s*>/i;

// Markup goes last in the head, so it overrides every rule the page sets there.
function intoHead(page: string, markup: string): string {
  return page.replace(HEAD_END, (tag) => `${markup}${tag}`);
}

function pageWithLook(page: string, look: Look): string {
  const styled = intoHead(page, `<style>${overrideCss(look)}</style>`);
  const sheets = fontSheetsOf([look.light, look.dark]);
  if (sheets.length === 0) return styled;
  const links = sheets
    .map(
      (sheet) =>
        `<link rel="stylesheet" href="${sheet.replaceAll("&", "&amp;")}" />`,
    )
    .join("");
  return intoHead(styled, links);
}

// The root class that the light and dark switch of a page sets opens a design in its home scheme,
// whatever the system scheme is. A design that states no home scheme follows the system.
export function pageInQuickDesign(
  page: string,
  { look, home }: { look: Look; home?: DesignNotes["home"] | undefined },
): string {
  const styled = pageWithLook(page, look);
  if (home === undefined) return styled;
  return intoHead(
    styled,
    `<script>document.documentElement.classList.add("${home}")</script>`,
  );
}
