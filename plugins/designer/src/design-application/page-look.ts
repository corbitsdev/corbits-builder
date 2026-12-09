import { overrideCss, type Look } from "@corbits-builder/schemas/theme-tokens";

const HEAD_END = /<\/head\s*>/i;

/**
 * The page with a look laid over its own styles. The look's stylesheet goes last in the head, so it
 * follows every rule the page sets there.
 */
export function pageWithLook(page: string, look: Look): string {
  const style = `<style>${overrideCss(look)}</style>`;
  return page.replace(HEAD_END, (tag) => `${style}${tag}`);
}
