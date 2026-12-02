import { expect, test } from "bun:test";
import {
  holds,
  makes,
  negated,
  parseFact,
  patternFact,
  resolveFacts,
  templateField,
  unmet,
} from "./facts.ts";

test("fact values preserve colons and templates resolve scalar and listed inputs", () => {
  const address = "https://example.com:8443/app";
  expect(parseFact(`live:${address}`)).toEqual({
    prefix: "live",
    value: address,
  });
  expect(
    resolveFacts(["live:{address}", "filed:{kinds}"], {
      address,
      kinds: ["requirements", "build_plan"],
    }),
  ).toEqual([`live:${address}`, "filed:requirements", "filed:build_plan"]);
  expect(makes("live:{address}", `live:${address}`)).toBe(true);
  expect(makes("live:{address}", "filed:requirements")).toBe(false);
  expect(parseFact("filed:")).toEqual({ prefix: "filed", value: "" });
  expect(parseFact("app_exists")).toEqual({ prefix: "app_exists" });
});

test("missing inputs leave templates unresolved and only complete word templates expand", () => {
  for (const input of [
    undefined,
    null,
    "requirements",
    {},
    { kind: undefined },
  ])
    expect(resolveFacts(["filed:{kind}"], input)).toEqual(["filed:{kind}"]);
  expect(resolveFacts(["filed:{kind}"], { kind: [] })).toEqual([]);
  expect(resolveFacts(["filed:{kind}"], { kind: null })).toEqual([
    "filed:null",
  ]);
  for (const fact of [
    "!filed:{kind}",
    "filed:{kind-name}",
    "filed:{kind}:extra",
  ])
    expect(templateField(fact)).toBeUndefined();
  expect(templateField("filed:{kind}")).toBe("kind");
  expect(patternFact("approved:build_plan")).toEqual({
    state: "approved",
    kind: "build_plan",
  });
  for (const fact of [
    "live:build_plan",
    "filed:{kind}",
    "filed:build-plan",
    "filed:",
  ])
    expect(patternFact(fact)).toBeUndefined();
});

test("negation and unresolved templates retain their truth rules", () => {
  const facts = new Set(["filed:build_plan", "live:https://example.com"]);
  expect(parseFact("!filed:build_plan")).toEqual({
    prefix: "filed",
    value: "build_plan",
    not: "filed:build_plan",
  });
  expect(parseFact("!app_exists")).toEqual({
    prefix: "app_exists",
    not: "app_exists",
  });
  expect(negated("!filed:build_plan")).toBe("filed:build_plan");
  expect(patternFact("!filed:build_plan")).toBeUndefined();
  expect(makes("filed:{kind}", "!filed:build_plan")).toBe(false);
  expect(holds("!filed:build_plan", facts)).toBe(false);
  expect(holds("!app_exists", facts)).toBe(true);
  expect(holds("filed:{kind}", facts)).toBe(true);
  expect(holds("approved:{kind}", facts)).toBe(false);
  expect(
    unmet([["approved:build_plan"], ["filed:{kind}", "!app_exists"]], facts),
  ).toEqual([]);
  expect(unmet([["approved:build_plan"], ["app_exists"]], facts)).toEqual([
    ["approved:build_plan"],
    ["app_exists"],
  ]);
});
