import {
  useStoredPreference,
  writeStoredPreference,
} from "./stored-preference.ts";

type PointerCursorsMode = "on" | "off";

const POINTER_CURSORS_KEY = "builder-pointer-cursors";
const POINTER_CURSORS_DEFAULT: PointerCursorsMode = "off";

export const parsePointerCursors = (raw: string): PointerCursorsMode | null =>
  raw === "on" || raw === "off" ? raw : null;

export function usePointerCursorsSetting(): boolean {
  return (
    useStoredPreference(
      POINTER_CURSORS_KEY,
      parsePointerCursors,
      POINTER_CURSORS_DEFAULT,
    ) === "on"
  );
}

export function writePointerCursors(enabled: boolean): void {
  writeStoredPreference(POINTER_CURSORS_KEY, enabled ? "on" : "off");
}
