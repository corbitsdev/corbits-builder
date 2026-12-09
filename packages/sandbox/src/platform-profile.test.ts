import { expect, test } from "bun:test";
import { platformAccess, type PlatformProfile } from "./posix-sandbox.ts";

const PROFILE: PlatformProfile = {
  readPaths: ["/read"],
  writePaths: ["/write"],
  machServices: ["com.example.service"],
};

test.each([
  ["darwin", PROFILE],
  ["linux", { readPaths: [], writePaths: [], machServices: [] }],
] as const)("the platform profile on %s", (platform, expected) => {
  expect(platformAccess(PROFILE, platform)).toEqual(expected);
});
