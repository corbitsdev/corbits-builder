// Operator credentials for one call each. RunControl's caller is already
// authenticated by the hub's routes, so the token only carries that actor to
// Core, which stamps its principal on what it records and refuses runs outside
// its scope. The key is random per process: a token never outlives the
// process, and none leaves it.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Caller } from "@corbits-experimental/core-hub";
import type { Actor } from "./types.ts";

export type OperatorTokens = {
  mint(actor: Actor): string;
  /** The caller a token names, or undefined for one this process did not mint. */
  caller(token: string): Caller | undefined;
};

const callerOf = (actor: Actor): Caller => ({
  id: actor.principal,
  // An empty scope reaches every run, which Core spells as no scope.
  ...(Object.keys(actor.scope).length > 0 ? { scope: actor.scope } : {}),
  ...(actor.erase === true ? { erase: true as const } : {}),
});

/**
 * A token is `<payload>.<mac>`, the payload the Caller itself. Only this process holds the key, so
 * a payload whose MAC verifies is one it wrote, and is read back as it was written.
 */
export function operatorTokens(): OperatorTokens {
  const key = randomBytes(32);
  const sign = (payload: string): Buffer =>
    createHmac("sha256", key).update(payload).digest();
  return {
    mint: (actor) => {
      const payload = Buffer.from(JSON.stringify(callerOf(actor))).toString(
        "base64url",
      );
      return `${payload}.${sign(payload).toString("base64url")}`;
    },
    caller: (token) => {
      const [payload, mac, ...rest] = token.split(".");
      if (payload === undefined || mac === undefined || rest.length > 0)
        return undefined;
      const given = Buffer.from(mac, "base64url");
      const expected = sign(payload);
      if (given.length !== expected.length || !timingSafeEqual(given, expected))
        return undefined;
      return JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      ) as Caller;
    },
  };
}
