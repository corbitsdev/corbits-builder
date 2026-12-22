import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isOnQuit, type OnQuit } from "./on-quit.ts";

// The choice is the app's own, so it stays in the app's folder, as the app icon does.
const file = (folder: string) => join(folder, "on-quit.json");

/** The choice kept in the app's folder; "ask" until the person has made one. */
export function readOnQuit(folder: string): OnQuit {
  try {
    const stored: unknown = JSON.parse(readFileSync(file(folder), "utf8"));
    if (
      typeof stored === "object" &&
      stored !== null &&
      "onQuit" in stored &&
      isOnQuit(stored.onQuit)
    )
      return stored.onQuit;
  } catch {
    // Nothing chosen yet.
  }
  return "ask";
}

export async function writeOnQuit(
  folder: string,
  onQuit: OnQuit,
): Promise<void> {
  await writeFile(file(folder), JSON.stringify({ onQuit }));
}
