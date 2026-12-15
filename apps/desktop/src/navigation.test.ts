import { expect, test } from "bun:test";
import { isAppURL, opensExternally } from "./navigation.ts";

test("only the server's origin loads in an app window", () => {
  const origin = "http://localhost:8100";
  expect(isAppURL("http://localhost:8100/projects/p-1", origin)).toBe(true);
  expect(isAppURL("http://127.0.0.1:8101/out/1/", origin)).toBe(false);
  expect(isAppURL("http://localhost:8100.example.com/", origin)).toBe(false);
  expect(isAppURL("https://accounts.example.com/oauth", origin)).toBe(false);
});

test("only web addresses go to the system browser", () => {
  expect(opensExternally("https://accounts.example.com/oauth")).toBe(true);
  expect(opensExternally("file:///etc/passwd")).toBe(false);
  expect(opensExternally("javascript:alert(1)")).toBe(false);
});
