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
import { surfacePlacement, UiSlot } from "./slots.ts";

describe("slots and v2 primitives", () => {
  test("rejects legacy v1 place names in UiSlot", () => {
    expect(UiSlot.allows("main-pane")).toBe(false);
    expect(UiSlot.allows("prompt-box")).toBe(false);
  });

  test("surfacePlacement derives mainPane and promptBox from semantic slot", () => {
    const canvasSurface = defineSurface({
      slot: "canvas",
      reply: "Tell me what to change…",
      input: type({}),
      output: type({ ok: "boolean" }),
      describe: { summary: "s", when: "w", unless: "u", fields: {} },
    });
    const placement = surfacePlacement(canvasSurface);
    expect(placement.mainPane).toBe(true);
    expect(placement.promptBox).toEqual({
      size: "sm",
      reply: "Tell me what to change…",
    });

    const modalSurface = defineSurface({
      slot: "modal",
      input: type({}),
      output: type({ ok: "boolean" }),
      describe: { summary: "s", when: "w", unless: "u", fields: {} },
    });
    const modalPlacement = surfacePlacement(modalSurface);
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

  test("surfacePlacement fails closed on stateful decisions and a status where none shows", () => {
    const base = {
      slot: "canvas" as const,
      input: type({}),
      output: type({ ok: "boolean" }),
    };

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
          status: () => undefined,
        },
        "stateless-status",
      ),
    ).toThrow(/status without state/);

    expect(() =>
      surfacePlacement(
        {
          ...base,
          slot: "modal",
          state: () => ({ ok: true }),
          status: () => undefined,
        },
        "modal-status",
      ),
    ).toThrow(/status in the modal slot/);

    // Stateful rail surfaces are included in mainPane tabs so they can render in the rail slot.
    const railSurface = surfacePlacement({
      slot: "rail",
      state: () => ({ ready: true }),
      input: type({}),
      output: type({}),
    });
    expect(railSurface.mainPane).toBe(true);
    expect(railSurface.promptBox).toBeNull();
  });

  test("only a corner surface is listed at the room's top right", () => {
    const placed = (slot: UiSlot) =>
      surfacePlacement({
        slot,
        state: () => ({ ready: true }),
        input: type({}),
        output: type({}),
      }).topRight;
    expect(placed("corner")).toBe(true);
    expect(placed("stage")).toBe(false);
    expect(placed("rail")).toBe(false);
  });
});
