import { expect, test } from "bun:test";
import { documentSection, firstSection, inShort } from "./in-short.ts";

test("the summary is the In short section as written, and nothing else", () => {
  const document = [
    "# Build plan",
    "",
    "## In short",
    "",
    "- **React and Postgres**, in **three phases**.",
    "- The riskiest part is **payments**; the fallback is invoices.",
    "",
    "## Stack",
    "",
    "- React",
  ].join("\n");

  expect(inShort(document)).toBe(
    "- **React and Postgres**, in **three phases**.\n- The riskiest part is **payments**; the fallback is invoices.",
  );
  expect(inShort("# Notes\n\n## Stack\n\n- React")).toBeUndefined();
});

test("a heading written with a trailing colon or trailing spaces is still the summary", () => {
  expect(inShort("## In short:\n\n- **Weekday walks** only.")).toBe(
    "- **Weekday walks** only.",
  );
  expect(inShort("## In short  :   \n\n- **Weekday walks** only.")).toBe(
    "- **Weekday walks** only.",
  );
  expect(inShort("## In short   \n\n- **Weekday walks** only.")).toBe(
    "- **Weekday walks** only.",
  );
  expect(inShort("## In shortly\n\n- **Weekday walks** only.")).toBeUndefined();
});

test("documentSection runs linearly on pathological whitespace lines", () => {
  const line = `## In short${" ".repeat(100_000)}x`;
  const started = performance.now();
  expect(documentSection(`${line}\n\nBody`, "In short")).toBeUndefined();
  expect(performance.now() - started).toBeLessThan(50);
});

test("firstSection strips frontmatter and leading H1, taking opening prose or the first H2 body", () => {
  expect(
    firstSection(
      "---\ntitle: Spec\nowner: product\n---\n\n# Spec\n\nCounter staff track weekend cake orders from phone call to pickup.\n\n## Details\n\nMore.",
    ),
  ).toBe("Counter staff track weekend cake orders from phone call to pickup.");

  expect(
    firstSection(
      "# Build Plan\n\n## Goal\n\n- **App**: Release notes board.\n- **Storage**: SQLite.\n\n## Stack\n\nHono and React.",
    ),
  ).toBe("- **App**: Release notes board.\n- **Storage**: SQLite.");

  expect(firstSection("# Title only\n\n")).toBeUndefined();
  expect(firstSection("# Title\n\n## Empty\n\n## Next\n\nReal body.")).toBe(
    "Real body.",
  );
  expect(firstSection("")).toBeUndefined();
});
