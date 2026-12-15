import {
  fontSheetsOf,
  overrideCss,
  type DesignNotes,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";

const HEAD_END = /<\/head\s*>/i;
const HTML_TAG = /<html(\s[^>]*)?>/i;
const CLASS_ATTR = /\bclass=(["'])([^"']*)\1/i;

// Markup goes last in the head, so it overrides every rule the page sets there.
function intoHead(page: string, markup: string): string {
  return page.replace(HEAD_END, (tag) => `${markup}${tag}`);
}

function withHtmlClass(page: string, name: string): string {
  return page.replace(HTML_TAG, (_tag, attrs: string | undefined) => {
    if (attrs === undefined) return `<html class="${name}">`;
    if (CLASS_ATTR.test(attrs)) {
      const updated = attrs.replace(
        CLASS_ATTR,
        (match, quote: string, existing: string) => {
          const classes = existing.trim().split(/\s+/).filter(Boolean);
          if (classes.includes(name)) return match;
          return `class=${quote}${[...classes, name].join(" ")}${quote}`;
        },
      );
      return `<html${updated}>`;
    }
    return `<html${attrs} class="${name}">`;
  });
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
// whatever the system scheme is. Setting it directly on <html> works inside sandboxed iframes that
// block scripts. A design that states no home scheme follows the system.
export function pageInQuickDesign(
  page: string,
  { look, home }: { look: Look; home?: DesignNotes["home"] | undefined },
): string {
  const styled = pageWithLook(page, look);
  if (home === undefined) return styled;
  return withHtmlClass(styled, home);
}
