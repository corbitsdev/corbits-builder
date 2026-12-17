import { describe, expect, test } from "bun:test";
import {
  afterClosingTab,
  keptTabs,
  parseProjectTabs,
  withTab,
} from "./project-tabs.ts";

const listed = [
  { id: "a", title: "Bakery orders" },
  { id: "b", title: "Dog walking bookings" },
  { id: "c", title: "Café staff rota" },
];

describe("project tabs", () => {
  test("opening a project adds its tab at the end, once", () => {
    expect(withTab(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(withTab(["a", "b"], "a")).toEqual(["a", "b"]);
  });

  test("closing the tab on screen hands over to the one after it, else the one before", () => {
    expect(afterClosingTab(["a", "b", "c"], "b", "b")).toEqual({
      show: "project",
      id: "c",
    });
    expect(afterClosingTab(["a", "b", "c"], "c", "c")).toEqual({
      show: "project",
      id: "b",
    });
  });

  test("closing the last tab on screen goes Home", () => {
    expect(afterClosingTab(["a"], "a", "a")).toEqual({ show: "home" });
  });

  test("closing a tab off screen leaves the screen as it is", () => {
    expect(afterClosingTab(["a", "b"], "a", "b")).toEqual({
      show: "unchanged",
    });
    expect(afterClosingTab(["a"], "a", null)).toEqual({ show: "unchanged" });
  });

  test("a stored list that is not a list of ids opens no tabs", () => {
    expect(parseProjectTabs('["a","b"]')).toEqual(["a", "b"]);
    expect(parseProjectTabs("{}")).toEqual([]);
    expect(parseProjectTabs("not json")).toEqual([]);
  });

  test("once the list has loaded, a tab whose project is gone drops", () => {
    const kept = keptTabs({
      stored: ["a", "gone", "c"],
      shown: null,
      shownTitle: undefined,
      projects: listed,
    });
    expect(kept.tabs).toEqual([
      { id: "a", title: "Bakery orders" },
      { id: "c", title: "Café staff rota" },
    ]);
    expect(kept.store).toEqual(["a", "c"]);
  });

  test("before the list has loaded, nothing is stored", () => {
    const kept = keptTabs({
      stored: ["a", "b"],
      shown: null,
      shownTitle: undefined,
      projects: null,
    });
    expect(kept.store).toBeNull();
  });

  test("the project on screen opens its tab at the end, once", () => {
    expect(
      keptTabs({
        stored: ["a"],
        shown: "b",
        shownTitle: undefined,
        projects: listed,
      }).store,
    ).toEqual(["a", "b"]);
    expect(
      keptTabs({
        stored: ["b", "a"],
        shown: "b",
        shownTitle: undefined,
        projects: listed,
      }).store,
    ).toEqual(["b", "a"]);
  });

  test("a starting project keeps its starting title until the list names it", () => {
    const starting = { stored: [], shown: "new", shownTitle: "A garden plan" };
    expect(keptTabs({ ...starting, projects: null }).tabs).toEqual([
      { id: "new", title: "A garden plan" },
    ]);
    expect(keptTabs({ ...starting, projects: listed }).tabs).toEqual([
      { id: "new", title: "A garden plan" },
    ]);
    expect(
      keptTabs({
        ...starting,
        projects: [...listed, { id: "new", title: "Garden plan" }],
      }).tabs.at(-1),
    ).toEqual({ id: "new", title: "Garden plan" });
  });
});
