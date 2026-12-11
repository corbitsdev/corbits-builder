import { expect, test } from "bun:test";
import { FONT_SERVICE } from "@corbits-builder/schemas/theme-tokens";

const FONT_FILES = "https://fonts.gstatic.com";
const POLICY = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/;

async function sourcesOf(page: string) {
  const html = await Bun.file(new URL(page, import.meta.url)).text();
  const policy = POLICY.exec(html)?.[1];
  if (policy === undefined) throw new Error(`${page} sets no policy`);
  const sources = new Map<string, string[]>();
  for (const directive of policy.split(";")) {
    const [name, ...values] = directive.trim().split(/\s+/);
    if (name !== undefined) sources.set(name, values);
  }
  return sources;
}

test.each(["../index.html", "../public/mockup-frame.html"])(
  "%s lets a design load its fonts from the font service",
  async (page) => {
    const sources = await sourcesOf(page);
    expect(sources.get("style-src")).toContain(new URL(FONT_SERVICE).origin);
    expect(sources.get("font-src")).toContain(FONT_FILES);
  },
);
