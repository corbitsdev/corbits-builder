import { expect, test } from "bun:test";
import { overrideCss } from "@corbits-builder/schemas/theme-tokens";
import { LOOK_SAMPLE } from "./look-sample.ts";
import { pageWithLook } from "./page-look.ts";
import { quickDesigns } from "./quick-designs.ts";

test("the sample page is restyled by every token a quick design sets", () => {
  for (const { look } of quickDesigns) {
    expect(pageWithLook(LOOK_SAMPLE, look)).toContain(
      `<style>${overrideCss(look)}</style></head>`,
    );
    for (const token of Object.keys(look.light))
      expect(LOOK_SAMPLE).toContain(`var(--${token})`);
  }
});
