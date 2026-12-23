import { expect, test } from "bun:test";
import { stampedVersion } from "./build-version.ts";

test("a clean tag is the manifest's version", () => {
  expect(stampedVersion("0.4.0", "v0.4.0")).toBe("0.4.0");
  expect(stampedVersion("0.4.0", "v0.4.0-rc.1")).toBe("0.4.0");
});

test("a build past a tag names the distance and the commit", () => {
  expect(stampedVersion("0.4.0", "v0.4.0-12-g1b8d97ca")).toBe(
    "0.4.0-12-g1b8d97ca",
  );
  expect(stampedVersion("0.4.1", "v0.4.0-3-gabc1234-dirty")).toBe(
    "0.4.0-3-gabc1234-dirty",
  );
  expect(stampedVersion("0.4.0", "v0.4.0-rc.1-5-gabc1234")).toBe(
    "0.4.0-rc.1-5-gabc1234",
  );
});

test("uncommitted changes on a tag are marked", () => {
  expect(stampedVersion("0.4.0", "v0.4.0-dirty")).toBe("0.4.0-dirty");
});

test("without a description the manifest's version stands", () => {
  expect(stampedVersion("0.4.0", undefined)).toBe("0.4.0");
});
