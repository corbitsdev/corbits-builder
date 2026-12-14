import type { ComponentType } from "react";
import { type } from "arktype";
import {
  isScreen,
  placeScreen,
  ScreenActionBuilder,
  SpecialistBuilder,
  type ProjectValues,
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

const ScreenCall = type({
  plugin: "string",
  action: "string",
});

/** The plugins' files the interface bundles, by path from this folder. */
export type ScreenFiles = {
  manifests: Record<string, unknown>;
  definitions: Record<string, unknown>;
  data: Record<string, unknown>;
  views: Record<string, ScreenView>;
};

type Installed = {
  host: ComponentType<ScreenHostProps>;
  listed: ComponentType<ListedHostProps>;
  placement: ReturnType<typeof placeScreen>;
};

let installed: ReadonlyMap<string, Installed> = new Map();

const key = (plugin: string, action: string) => `${plugin} ${action}`;

/** No plugins share a handle anymore; kept for callers that read selection keys. */
export const selectionNames = (): string[] => [];

/** Finds the screen a question names, or undefined when this interface has no screen for it. */
export const screensFor =
  (_values: ProjectValues) =>
  ({ plugin, action }: { plugin: string; action?: string }) => {
    if (action === undefined) return undefined;
    return installed.get(key(plugin, action));
  };

export type ScreenLookup = ReturnType<typeof screensFor>;

type PluginScreensRoom = {
  screens: readonly ShownScreen[];
  screenOf: ScreenLookup;
  supplies: HostSupplies;
  act: ListedHostProps["act"];
};

/** Makes every screen action in the given files drawable. */
export function installScreens({
  manifests,
  definitions,
  data,
  views,
}: ScreenFiles) {
  const definitionOf = byAction(definitions);
  const dataOf = byAction(data);
  const viewOf = byAction(views);
  installed = new Map(
    Object.entries(manifests).flatMap(([path, raw]) => {
      const folder = pluginFolder(path);
      const { handle, actions } = SpecialistBuilder.assert(raw);
      return Object.entries(actions).flatMap(([action, entry]) => {
        const files = `${folder} ${action}`;
        const view = viewOf.get(files);
        if (view === undefined) return [];
        const name = key(handle, action);
        const declared = ScreenActionBuilder.assert(entry);
        const screen = definitionOf.get(files);
        if (!isScreen(screen))
          throw new Error(
            `${name}'s src/${action}/definition.ts exports no screen.`,
          );
        const shipped = dataOf.get(files);
        if (shipped !== undefined && !screen.data)
          throw new Error(`${name} ships data its screen has no schema for.`);
        const validatedData =
          shipped === undefined ? undefined : screen.data?.assert(shipped);
        const host = screenHost(
          name,
          declared,
          { screen, view, data: validatedData },
          handle,
        );
        const listed = listedHost(name, handle, view);
        return [
          [
            name,
            {
              host,
              listed,
              placement: placeScreen(name, screen),
            },
          ] as const,
        ];
      });
    }),
  );
}

/** Whether a call's plugin and action name an installed screen. */
export function namesScreen(input: unknown): boolean {
  if (!ScreenCall.allows(input)) return false;
  return installed.has(key(input.plugin, input.action));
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
      entries: screen.entries,
    });
  }
  return { tabs, rereadIn };
}
