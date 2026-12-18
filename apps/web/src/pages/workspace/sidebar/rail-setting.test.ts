import { beforeEach, describe, expect, test } from "bun:test";
import { railStorageKey, readRailOpen, writeRailOpen } from "./rail-setting.ts";

describe("rail-setting", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, value: string) => {
            store.set(key, value);
          },
        },
      },
      configurable: true,
    });
  });

  test("defaults to closed when nothing is stored", () => {
    expect(readRailOpen("proj-1")).toBe(false);
  });

  test("persists rail open state per project in localStorage", () => {
    writeRailOpen("proj-1", true);
    writeRailOpen("proj-2", false);
    expect(store.get(railStorageKey("proj-1"))).toBe("open");
    expect(store.get(railStorageKey("proj-2"))).toBe("closed");
    expect(readRailOpen("proj-1")).toBe(true);
    expect(readRailOpen("proj-2")).toBe(false);
  });
});
