import { describe, expect, test } from "bun:test";
import type { SurfaceStatus } from "@corbits-builder/plugin";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import { buildTopRight } from "./room-view-builders.ts";

const FAILED: SurfaceStatus = {
  label: "Sync failed",
  icon: "cloud-alert",
  tone: "failed",
};

const tab = (
  value: string,
  topRight: boolean,
  status: SurfaceStatus | undefined,
): PluginTab => ({
  value,
  label: "Sync",
  topRight,
  status,
  pane: {
    kind: "plugin",
    name: value,
    Listed: () => null,
    listed: {
      state: null,
      act: () => Promise.resolve(undefined),
      host: {} as never,
    },
  },
});

describe("buildTopRight", () => {
  test("lists a top-right surface only, by its status or else its name, opening its tab", () => {
    const opened: string[] = [];
    const shown = buildTopRight(
      [
        tab("plugin-a-corner", true, FAILED),
        tab("plugin-a-stage", false, FAILED),
        tab("plugin-a-quiet", true, undefined),
      ],
      (value) => opened.push(value),
    );
    expect(shown).toEqual([
      {
        tab: "Sync",
        label: "Sync failed",
        icon: "cloud-alert",
        tone: "destructive",
        onOpen: expect.any(Function),
      },
      {
        tab: "Sync",
        label: "Sync",
        icon: undefined,
        tone: "neutral",
        onOpen: expect.any(Function),
      },
    ]);
    shown[0]?.onOpen();
    expect(opened).toEqual(["plugin-a-corner"]);
  });
});
