import { expect, test } from "bun:test";
import { customProperties, rules } from "./stylesheet.ts";

const CSS = `@import url("fonts.css");
:root {
  /* --ghost: #000; */
  --background: #fff;
  --font-sans: "Avenir Next",
    sans-serif;
  color: black;
}
@media (prefers-color-scheme: dark) {
  :root:not(.dark):not(.light) { --background: #111; }
}
.dark { --background: #000 }
`;

test("a rule's custom properties are read by exact selector, without comments or other declarations", () => {
  expect(customProperties(CSS, ":root")).toEqual(
    new Map([
      ["background", "#fff"],
      ["font-sans", '"Avenir Next",\n    sans-serif'],
    ]),
  );
  expect(customProperties(CSS, ".dark")).toEqual(
    new Map([["background", "#000"]]),
  );
});

test("a comment that holds braces and a rule of the same selector is not the rule", () => {
  const css = `/* } :root { --background: #000; } { */
:root { --background: #fff; }`;
  expect(customProperties(css, ":root")).toEqual(
    new Map([["background", "#fff"]]),
  );
});

test("a semicolon, a comment mark and a brace in a quoted string are the value's own text", () => {
  const css = `:root {
  --separator: "; /* { }";
  --quote: 'it\\'s; }';
  --after: 1px;
}`;
  expect(customProperties(css, ":root")).toEqual(
    new Map([
      ["separator", '"; /* { }"'],
      ["quote", "'it\\'s; }'"],
      ["after", "1px"],
    ]),
  );
});

test("a semicolon in parentheses and a block in braces are a custom property's own value, and open no rule", () => {
  const css = `:root {
  --icon: url(data:image/png;base64,AAAA);
  --theme: {foreground: red; background: blue};
  --attr: [a;b] (c{d;e}f);
  --after: 1px;
}
.dark { --background: #000; }`;
  expect(rules(css).map(({ prelude }) => prelude.trim())).toEqual([
    ":root",
    ".dark",
  ]);
  expect(customProperties(css, ":root")).toEqual(
    new Map([
      ["icon", "url(data:image/png;base64,AAAA)"],
      ["theme", "{foreground: red; background: blue}"],
      ["attr", "[a;b] (c{d;e}f)"],
      ["after", "1px"],
    ]),
  );
});

test("a bracket, a brace and a comment mark in an unquoted url() are the address's own text", () => {
  const css = `:root {
  --icon: url(https://example.com/a[b.svg);
  --glob: URL( https://example.com/*{c.svg );
  --after: 1px;
}
.dark { --background: #000; }`;
  expect(rules(css).map(({ prelude }) => prelude.trim())).toEqual([
    ":root",
    ".dark",
  ]);
  expect(customProperties(css, ":root")).toEqual(
    new Map([
      ["icon", "url(https://example.com/a[b.svg)"],
      ["glob", "URL( https://example.com/*{c.svg )"],
      ["after", "1px"],
    ]),
  );
});

test("a custom property is named by the grammar of a CSS identifier, and a block in braces is its value", () => {
  const css = ":root { --café: { .fake { x:y } }; --foo\\:bar: 2; --after: 1 }";
  expect(rules(css).map(({ prelude }) => prelude.trim())).toEqual([":root"]);
  expect(customProperties(css, ":root")).toEqual(
    new Map([
      ["café", "{ .fake { x:y } }"],
      ["foo\\:bar", "2"],
      ["after", "1"],
    ]),
  );
});

test("a custom property declared with no value is kept, empty", () => {
  expect(customProperties(":root { --zero:; --one: 1 }", ":root")).toEqual(
    new Map([
      ["zero", ""],
      ["one", "1"],
    ]),
  );
});

test("a stylesheet without the rule has no custom properties to give", () => {
  expect(customProperties(CSS, ".light")).toBeUndefined();
});
