import type { ComponentType } from "react";
import {
  isSurface,
  DirectorPlugin,
  SurfaceActionBuilder,
  surfacePlacement,
} from "@corbits-builder/plugin";
import type { ShownScreen } from "@corbits-builder/schemas/project";
import { byAction, pluginFolder, screenWords } from "../roles.ts";
import type { PluginTab } from "./plugin-screens.tsx";
import {
  listedHost,
  screenHost,
  type HostSupplies,
  type ListedHostProps,
  type ScreenHostProps,
  type ScreenView,
} from "./screen-question.tsx";

/** The plugins' files the interface bundles, by path from this folder. */
export type ScreenFiles = {
  manifests: Record<string, unknown>;
  definitions: Record<string, unknown>;
  views: Record<string, ScreenView>;
};

type Installed = {
  host: ComponentType<ScreenHostProps>;
  listed: ComponentType<ListedHostProps>;
  placement: ReturnType<typeof surfacePlacement>;
};

// While developing, an edit to anything this file imports re-runs it and would empty the list, and
// the file that fills it is not run again: every screen then reads as one this interface lacks.
// The list is carried across the update instead.
const kept: { installed?: ReadonlyMap<string, Installed> } | undefined =
  import.meta.hot?.data;

let installed: ReadonlyMap<string, Installed> = kept?.installed ?? new Map();

const key = (plugin: string, action: string) => `${plugin} ${action}`;

/** Finds the screen a question names, or undefined when this interface has no screen for it. */
export function screenFor({
  plugin,
  action,
}: {
  plugin: string;
  action?: string;
}) {
  if (action === undefined) return undefined;
  return installed.get(key(plugin, action));
}

export type ScreenLookup = typeof screenFor;

type PluginScreensRoom = {
  screens: readonly ShownScreen[];
  screenOf: ScreenLookup;
  supplies: HostSupplies;
  act: ListedHostProps["act"];
};

/** Makes every screen action in the given files drawable. */
export function installScreens({ manifests, definitions, views }: ScreenFiles) {
  const definitionOf = byAction(definitions);
  const viewOf = byAction(views);
  installed = new Map(
    Object.entries(manifests).flatMap(([path, raw]) => {
      const folder = pluginFolder(path);
      const { handle, actions } = DirectorPlugin.assert(raw);
      return Object.entries(actions).flatMap(([action, entry]) => {
        const files = `${folder} ${action}`;
        const view = viewOf.get(files);
        if (view === undefined) return [];
        const name = key(handle, action);
        const declared = SurfaceActionBuilder.assert(entry);
        const screen = definitionOf.get(files);
        if (!isSurface(screen))
          throw new Error(
            `${name}'s src/${action}/definition.ts exports no surface.`,
          );
        const placement = surfacePlacement(screen, name);
        const host = screenHost(
          name,
          declared,
          { screen, view },
          handle,
          placement,
        );
        const listed = listedHost(name, handle, view);
        return [
          [
            name,
            {
              host,
              listed,
              placement,
            },
          ] as const,
        ];
      });
    }),
  );
  if (kept !== undefined) kept.installed = installed;
}

/** The project view's plugin tabs, and when the clock alone next changes any shown screen. */
export function pluginTabs(room: PluginScreensRoom) {
  const tabs: PluginTab[] = [];
  let rereadIn: number | undefined;
  for (const screen of room.screens) {
    const entry = room.screenOf(screen);
    if (entry === undefined) continue;
    const { changesIn } = screen;
    if (changesIn !== undefined)
      rereadIn = Math.min(rereadIn ?? Infinity, changesIn);
    if (!entry.placement.mainPane) continue;
    const { listed: Listed } = entry;
    tabs.push({
      value: `plugin-${screen.plugin}-${screen.action}`,
      label:
        screenWords(screen.plugin, screen.action)?.label({}) ?? screen.action,
      pane: {
        kind: "plugin",
        name: `${screen.plugin} ${screen.action}`,
        Listed,
        listed: {
          state: screen.state,
          act: room.act,
          host: room.supplies,
        },
      },
      topRight: entry.placement.topRight,
      status: screen.status,
    });
  }
  return { tabs, rereadIn };
}
