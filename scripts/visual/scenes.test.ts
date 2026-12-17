import { expect, test } from "bun:test";
import {
  aliasProblems,
  aliasedStories,
  byScene,
  canonicalStories,
  loadAliases,
  DERIVED,
  derivedSceneId,
  loadRegistry,
  registryProblems,
  sceneIds,
  unregistered,
} from "./scenes.ts";

test("the committed registry is well formed: unique, consecutive, one ID per story", async () => {
  const registry = await loadRegistry();
  expect(registryProblems(registry)).toEqual([]);
  expect(Object.keys(registry)).toHaveLength(14);
});

test("registered stories keep their number and others get a stable derived ID", () => {
  const registry = { "S-01": "a--one", "S-02": "b--two" };
  const ids = sceneIds(registry, ["b--two", "c--three"]);
  expect(ids["b--two"]).toBe("S-02");
  expect(ids["c--three"]).toMatch(DERIVED);
  expect(ids["c--three"]).toBe(derivedSceneId("c--three"));
  expect(derivedSceneId("c--three")).not.toBe(derivedSceneId("c--four"));
});

test("registry problems are named", () => {
  expect(registryProblems({ "S-01": "a--one", "S-03": "b--two" })).toContain(
    "IDs are not consecutive at S-02",
  );
  expect(registryProblems({ "S-01": "a--one", "S-02": "a--one" })).toContain(
    "A story has two IDs",
  );
  expect(registryProblems({ "X-1": "a--one" }).join()).toContain("Bad ID X-1");
});

test("tagged stories missing from the registry are listed", () => {
  expect(unregistered({ "S-01": "a--one" }, ["b--two", "a--one"])).toEqual([
    "b--two",
  ]);
});

test("the committed aliases are well formed", async () => {
  expect(aliasProblems(await loadRegistry(), await loadAliases())).toEqual([]);
});

test("an alias folds onto its scene's story and keeps the scene number", () => {
  const registry = { "S-01": "a--one" };
  const aliases = { "S-01": ["b--uno"] };
  expect(canonicalStories(registry, aliases)("b--uno")).toBe("a--one");
  expect(canonicalStories(registry, aliases)("c--other")).toBe("c--other");
  expect(sceneIds(registry, ["b--uno"], aliases)["b--uno"]).toBe("S-01");
});

test("an alias can name a scene without a number by its current story", () => {
  const registry = { "S-01": "a--one" };
  const aliases = { "c--new": ["c--old"] };
  expect(canonicalStories(registry, aliases)("c--old")).toBe("c--new");
  expect(sceneIds(registry, ["c--old"], aliases)["c--old"]).toBe(
    derivedSceneId("c--new"),
  );
  expect(aliasProblems(registry, aliases)).toEqual([]);
  expect(aliasProblems(registry, { "a--one": ["c--old"] })).toContain(
    "a--one has a number, so key its aliases by that",
  );
});

test("a standing scene brings its earlier names, any other only when picked", () => {
  const aliases = { "S-01": ["b--uno"], "c--new": ["c--old"] };
  expect(aliasedStories(aliases, []).sort()).toEqual(["b--uno"]);
  expect(aliasedStories(aliases, ["c--new"]).sort()).toEqual([
    "b--uno",
    "c--new",
    "c--old",
  ]);
  expect(aliasedStories(aliases, ["c--old"]).sort()).toEqual([
    "b--uno",
    "c--new",
    "c--old",
  ]);
});

test("alias problems are named", () => {
  const registry = { "S-01": "a--one", "S-02": "b--two" };
  expect(aliasProblems(registry, { "S-09": ["c--x"] })).toContain(
    "Alias for unknown scene S-09",
  );
  expect(aliasProblems(registry, { "S-01": ["b--two"] })).toContain(
    "b--two is a scene's own story, not an alias",
  );
  expect(
    aliasProblems(registry, { "S-01": ["c--x"], "S-02": ["c--x"] }),
  ).toContain("c--x is an alias twice");
});

test("report order is S- scenes by number, then H- scenes by ID, then variant", () => {
  const scenes: Record<string, string> = {
    a: "S-10",
    b: "S-02",
    c: "H-000001",
    d: "H-FFFFFF",
  };
  const pairs = [
    { id: "d", variant: "x" },
    { id: "a", variant: "y" },
    { id: "c", variant: "x" },
    { id: "b", variant: "x" },
    { id: "a", variant: "x" },
  ];
  expect(
    pairs
      .sort(byScene(scenes))
      .map((pair) => `${scenes[pair.id]} ${pair.variant}`),
  ).toEqual(["S-02 x", "S-10 x", "S-10 y", "H-000001 x", "H-FFFFFF x"]);
});
