import { expect, test } from "bun:test";
import { moveToSidecar } from "./sidecar-root.ts";

const ROOT = { hub: "/app", sidecar: "/Users/admin/builder" };

test.each([
  ["/app", "/Users/admin/builder"],
  ["/app/node_modules/x", "/Users/admin/builder/node_modules/x"],
  ["/application/x", "/application/x"],
  ["/usr/bin/rg", "/usr/bin/rg"],
])("%s on the sidecar is %s", (path, moved) => {
  expect(moveToSidecar(path, ROOT)).toBe(moved);
});
