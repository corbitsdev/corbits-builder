import { expect, test } from "bun:test";
import { evaluate, matchPattern, mayDelegate, type Grant } from "./evaluate.ts";

const allow = (resource: string, action: string): Grant => ({
  resource,
  action,
  effect: "allow",
});
const deny = (resource: string, action: string): Grant => ({
  resource,
  action,
  effect: "deny",
});

test("a pattern's star matches any run of characters, anchored at both ends", () => {
  expect(matchPattern("*", "project:p1")).toBe(true);
  expect(matchPattern("project:*", "project:p1")).toBe(true);
  expect(matchPattern("project:*", "project:")).toBe(true);
  expect(matchPattern("project:*", "artifact:a1")).toBe(false);
  expect(matchPattern("*:p1", "project:p1")).toBe(true);
  expect(matchPattern("a*a", "a")).toBe(false);
  expect(matchPattern("a*b*c", "a-b-c")).toBe(true);
  expect(matchPattern("a*b*c", "a-c-b")).toBe(false);
  expect(matchPattern("read", "reads")).toBe(false);
});

test("a matching deny beats any allow, and nothing matching decides nothing", () => {
  const grants = [allow("*", "*"), deny("project:secret", "read")];
  expect(evaluate(grants, "project:open", "read")).toBe("allow");
  expect(evaluate(grants, "project:secret", "read")).toBe("deny");
  expect(evaluate(grants, "project:secret", "manage")).toBe("allow");
  expect(evaluate([allow("tenant:*", "create")], "tenant:t1", "read")).toBe(
    undefined,
  );
});

test("a role is delegable only within the issuer's undenied authority", () => {
  const owner = [allow("*", "*")];
  const member = [allow("*", "read")];
  expect(mayDelegate(owner, member)).toBe(true);
  expect(mayDelegate(member, owner)).toBe(false);
  expect(mayDelegate([...owner, deny("project:p1", "read")], member)).toBe(
    false,
  );
  expect(mayDelegate([...owner, deny("*", "delete")], member)).toBe(true);
  expect(mayDelegate([], [deny("*", "*")])).toBe(true);
});
