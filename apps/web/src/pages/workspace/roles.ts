import { type } from "arktype";
import {
  isSurface,
  SpecialistBuilder,
  surfacePlacement,
} from "@corbits-builder/plugin";

/** What a person reads of a screen in the conversation, from its definition. */
export type ScreenWords = {
  label: (input: unknown) => string | undefined;
  chose: (output: unknown) => string | undefined;
  reply: string | undefined;
  /** The screen asks the person to accept something, such as approving a document. */
  decides: boolean;
  /** The kind of filed artifact the screen shows more of, when it says. */
  shows: string | undefined;
  /** Whether attaching project materials settles this screen directly. */
  settlesOnMaterials: boolean;
};
let screens: ReadonlyMap<string, ScreenWords> = new Map();

// A bundled file's plugin folder and, for a file of an action's folder, the action.
const PLUGIN_FILE = /plugins\/([^/]+)\/(?:plugin\.ts|src\/([^/]+)\/[^/]+)$/;

/** The plugin folder a bundled file is in. */
export const pluginFolder = (path: string) => PLUGIN_FILE.exec(path)?.[1];

/** Each bundled file of one kind, by its plugin folder and action, such as "designer choose". */
export function byAction<File>(files: Readonly<Record<string, File>>) {
  return new Map<string, File>(
    Object.entries(files).flatMap(([path, file]) => {
      const matched = PLUGIN_FILE.exec(path);
      return matched?.[2] === undefined
        ? []
        : [[`${matched[1]} ${matched[2]}`, file] as const];
    }),
  );
}

/** Makes what a person reads of each screen known, from its plugin manifest and definition. */
export function installRoles({
  manifests,
  definitions,
}: {
  manifests: Readonly<Record<string, unknown>>;
  definitions: Readonly<Record<string, unknown>>;
}) {
  const definitionOf = byAction(definitions);
  const plugins = Object.entries(manifests).map(([path, raw]) => ({
    folder: pluginFolder(path),
    builder: SpecialistBuilder.assert(raw),
  }));
  screens = new Map(
    plugins.flatMap(({ folder, builder }) =>
      Object.keys(builder.actions).flatMap((action) => {
        const screen = definitionOf.get(`${folder} ${action}`);
        if (!isSurface(screen) || screen.describe.says === undefined) return [];
        const { label, chose } = screen.describe.says;
        const box = surfacePlacement(screen).promptBox;
        const words: ScreenWords = {
          label: (raw) => {
            const input = screen.input(raw);
            return input instanceof type.errors ? undefined : label(input);
          },
          chose: (raw) => {
            const output = screen.output(raw);
            return output instanceof type.errors || chose === undefined
              ? undefined
              : chose(output);
          },
          reply: box?.reply,
          decides: box?.decision !== undefined,
          shows: screen.artifactKind,
          settlesOnMaterials: typeof screen.settlesOnMaterials === "function",
        };
        return [[`${builder.handle} ${action}`, words] as const];
      }),
    ),
  );
}

/** What a person reads of a plugin's screen, by its handle and action, when it says. */
export const screenWords = (plugin: string, action: string) =>
  screens.get(`${plugin} ${action}`);
