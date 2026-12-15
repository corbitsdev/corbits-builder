import { describe, expect, test } from "bun:test";
import { type } from "arktype";
import {
  bindIntents,
  defineDirector,
  defineIntent,
  defineSurface,
  isDirector,
  isIntent,
  isSurface,
} from "./definitions.ts";
import {
  breakpointForWidth,
  DESKTOP_RAIL_MIN_PX,
  resolveSlot,
  surfacePlacement,
  TABLET_MIN_PX,
  UiSlot,
} from "./slots.ts";

describe("slots and v2 primitives", () => {
  test("rejects legacy v1 place names in UiSlot", () => {
    expect(UiSlot.allows("main-pane")).toBe(false);
    expect(UiSlot.allows("prompt-box")).toBe(false);
  });

  test("resolves breakpoint thresholds at 90rem and 48rem", () => {
    expect(breakpointForWidth(DESKTOP_RAIL_MIN_PX)).toBe("desktop");
    expect(breakpointForWidth(DESKTOP_RAIL_MIN_PX - 1)).toBe("tablet");
    expect(breakpointForWidth(TABLET_MIN_PX)).toBe("tablet");
    expect(breakpointForWidth(TABLET_MIN_PX - 1)).toBe("mobile");
  });

  test("keeps modal as a centered popup dialog across every viewport", () => {
    expect(resolveSlot("modal", "desktop")).toBe("modal");
    expect(resolveSlot("modal", "tablet")).toBe("modal");
    expect(resolveSlot("modal", "mobile")).toBe("modal");
  });

  test("docks rail on wide desktop and drops to a bottom sheet below 90rem", () => {
    expect(resolveSlot("rail", "desktop")).toBe("rail");
    expect(resolveSlot("rail", "tablet")).toBe("sheet");
    expect(resolveSlot("rail", "mobile")).toBe("sheet");
  });

  test("surfacePlacement derives mainPane, promptBox, and entries from semantic slot", () => {
    const canvasSurface = defineSurface({
      slot: "canvas",
      persistence: "sticky",
      opensOverProject: true,
      reply: "Tell me what to change…",
      input: type({}),
      output: type({ ok: "boolean" }),
      describe: { summary: "s", when: "w", unless: "u", fields: {} },
    });
    const placement = surfacePlacement(canvasSurface);
    expect(placement.persistence).toBe("sticky");
    expect(placement.mainPane).toBe(true);
    expect(placement.opensOverProject).toBe(true);
    expect(placement.promptBox).toEqual({
      size: "sm",
      reply: "Tell me what to change…",
    });

    const modalSurface = defineSurface({
      slot: "modal",
      persistence: "turn",
      input: type({}),
      output: type({ ok: "boolean" }),
      describe: { summary: "s", when: "w", unless: "u", fields: {} },
    });
    const modalPlacement = surfacePlacement(modalSurface);
    expect(modalPlacement.persistence).toBe("turn");
    expect(modalPlacement.mainPane).toBe(false);
    expect(modalPlacement.promptBox).toEqual({ size: "md" });
  });

  test("bindIntents dispatches typed plugin intents without codegen", async () => {
    const calls: Array<{
      intent: string;
      input: Record<string, unknown> | undefined;
    }> = [];
    const intents = {
      updateTokens: defineIntent({
        says: "Update design tokens",
        input: type({ accent: "string" }),
        describe: { fields: { accent: { about: "Accent color" } } },
        writes: [],
        run: () => ({ saves: [] }),
      }),
    };

    const bound = bindIntents(intents, async (intent, input) => {
      calls.push({ intent, input });
      return true;
    });

    expect(await bound.updateTokens({ accent: "#111111" })).toBe(true);
    expect(calls).toEqual([
      { intent: "updateTokens", input: { accent: "#111111" } },
    ]);
  });

  test("type guards distinguish Director, Intent, and Surface", () => {
    const director = defineDirector({
      input: type({}),
      describe: { summary: "s", when: "w", unless: "u", fields: {} },
    });
    const intent = defineIntent({
      says: "Mutate",
      input: type({}),
      describe: { fields: {} },
      writes: [],
      run: () => ({ saves: [] }),
    });
    const surface = defineSurface({
      slot: "stage",
      input: type({}),
      output: type({ ok: "boolean" }),
      describe: { summary: "s", when: "w", unless: "u", fields: {} },
    });

    expect(isDirector(director)).toBe(true);
    expect(isSurface(director)).toBe(false);
    expect(isIntent(intent)).toBe(true);
    expect(isSurface(surface)).toBe(true);
  });

  test("surfacePlacement fails closed on legacy fields, stateful decisions, and stateless entries", () => {
    const base = {
      slot: "canvas" as const,
      input: type({}),
      output: type({ ok: "boolean" }),
    };

    expect(() =>
      surfacePlacement({ ...base, places: {} } as never, "legacy"),
    ).toThrow(/removed v1 field "places"/);

    expect(() =>
      surfacePlacement(
        {
          ...base,
          state: () => ({ ok: true }),
          decision: { accept: "Approve", offer: () => undefined },
        },
        "stateful-decision",
      ),
    ).toThrow(/state and decision/);

    expect(() =>
      surfacePlacement(
        {
          ...base,
          entries: { "top-right": { status: () => undefined } },
        },
        "stateless-entries",
      ),
    ).toThrow(/entries without state/);

    // Stateful rail surfaces are included in mainPane tabs so they can render and dock in rail.
    const railSurface = surfacePlacement({
      slot: "rail",
      persistence: "pinned",
      state: () => ({ ready: true }),
      input: type({}),
      output: type({}),
    });
    expect(railSurface.mainPane).toBe(true);
    expect(railSurface.promptBox).toBeNull();
  });
});
