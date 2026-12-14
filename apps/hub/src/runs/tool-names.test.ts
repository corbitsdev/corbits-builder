import { expect, test } from "bun:test";
import { wireToolName } from "./tool-names.ts";

test("an MCP tool is named <server>.<tool> on the wire and a native tool keeps its name", () => {
  expect(wireToolName("browser__browser_navigate")).toBe(
    "browser.browser_navigate",
  );
  expect(wireToolName("read_file")).toBe("read_file");
});
