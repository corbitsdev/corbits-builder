import { describe, expect, test } from "bun:test";
import { parseServerEnv } from "./environment.ts";

describe("parseServerEnv", () => {
  test("parses LIVE_APP_PORTS into a validated port range", () => {
    expect(
      parseServerEnv({ LIVE_APP_PORTS: "4100-4119" }).LIVE_APP_PORTS,
    ).toEqual({
      from: 4100,
      to: 4119,
    });
    expect(parseServerEnv({}).LIVE_APP_PORTS).toBeUndefined();
  });

  test("rejects inverted or out-of-range LIVE_APP_PORTS", () => {
    for (const invalid of ["4119-4100", "0-10", "4100-70000", "4100"]) {
      expect(() => parseServerEnv({ LIVE_APP_PORTS: invalid })).toThrow(
        "LIVE_APP_PORTS",
      );
    }
  });
});
