import { expect, test } from "bun:test";
import { join } from "node:path";
import client from "../starter/client/package.json";

const SHEET = join(import.meta.dir, "../starter/client/react-ui.d.ts");

// The kit is pinned exactly, so its props change only with the pin: a pin bump fails here until
// the sheet is checked against the new version and its header names it.
test("the react-ui prop sheet is written for the kit version the web-app starter pins", async () => {
  const sheet = await Bun.file(SHEET).text();
  expect(sheet).toStartWith(
    `// @corbits/react-ui ${client.dependencies["@corbits/react-ui"]}:`,
  );
});
