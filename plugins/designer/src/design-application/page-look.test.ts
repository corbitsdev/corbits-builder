import { expect, test } from "bun:test";
import { overrideCss, type Look } from "@corbits-builder/schemas/theme-tokens";
import { pageWithLook } from "./page-look.ts";

const LOOK: Look = { light: { primary: "#b4613f" }, dark: {} };
const STYLE = `<style>${overrideCss(LOOK)}</style>`;

test.each([
  [
    "last in the head, after the page's own styles",
    "<!doctype html><html><head><style>:root{--primary:red}</style></HEAD><body></body></html>",
    "<!doctype html><html><head><style>:root{--primary:red}</style>STYLE</HEAD><body></body></html>",
  ],
  [
    "before the body of a page with no head",
    '<!doctype html><html><body class="app"><h1>Walks</h1></body></html>',
    '<!doctype html><html>STYLE<body class="app"><h1>Walks</h1></body></html>',
  ],
  ["at the end of a fragment", "<h1>Walks</h1>", "<h1>Walks</h1>STYLE"],
])("a look's stylesheet goes %s", (_case, page, expected) => {
  expect(pageWithLook(page, LOOK)).toBe(expected.replace("STYLE", STYLE));
});
