import { overrideCss, type Look } from "@corbits-builder/schemas/theme-tokens";

const BODY_START = /<body[\s>]/i;
const HEAD_END = /<\/head\s*>/i;

/**
 * The page with a look laid over its own styles. The look's stylesheet goes last in the head, so it
 * follows every rule the page sets there; a page with no head takes it just before its body, which
 * the parser still places in the head, and a fragment with neither takes it at its end.
 */
export function pageWithLook(page: string, look: Look): string {
  const style = `<style>${overrideCss(look)}</style>`;
  if (HEAD_END.test(page))
    return page.replace(HEAD_END, (tag) => `${style}${tag}`);
  if (BODY_START.test(page))
    return page.replace(BODY_START, (tag) => `${style}${tag}`);
  return `${page}${style}`;
}
