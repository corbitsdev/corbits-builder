import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type } from "arktype";

const DemoAccount = type({
  email: "string.email",
  password: "string > 0",
});

const WEB_APP_STARTER = resolve(import.meta.dir, "../assets/starters/web-app");

describe("web-app starter", () => {
  test("ships valid demo-account.json referenced by server/src/demo-account.ts", () => {
    const demoAccountPath = resolve(
      WEB_APP_STARTER,
      "server/src/data/demo-account.json",
    );
    expect(existsSync(demoAccountPath)).toBe(true);

    const parsed = DemoAccount.assert(
      JSON.parse(readFileSync(demoAccountPath, "utf8")),
    );
    expect(parsed.email.length).toBeGreaterThan(0);
    expect(parsed.password.length).toBeGreaterThan(0);
  });
});
