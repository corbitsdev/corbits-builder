import { expect, test } from "bun:test";
import { LOOK_SAMPLE } from "./look-sample.ts";
import { quickDesigns } from "./quick-designs.ts";

const lookTokens = new Set(
  quickDesigns.flatMap(({ look }) => [
    ...Object.keys(look.light),
    ...Object.keys(look.dark),
  ]),
);

test.each([...lookTokens])("the look sample reads --%s", (token) => {
  expect(LOOK_SAMPLE).toContain(`var(--${token})`);
});
