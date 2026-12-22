import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";

/** A choice the person made for the app, kept under one key of its own JSON file. */
export function keptChoice<T>({
  file,
  key,
  isChoice,
  fallback,
  name,
  log,
}: {
  /** Asked for at each read and write, so a path that cannot be had is a failed read or write. */
  file: () => string;
  key: string;
  isChoice: (value: unknown) => value is T;
  fallback: NoInfer<T>;
  /** What the log calls the choice when it cannot be kept. */
  name: string;
  log: (line: string) => void;
}) {
  return {
    read(): T {
      try {
        const stored = JSON.parse(readFileSync(file(), "utf8")) as Record<
          string,
          unknown
        >;
        const choice = stored[key];
        if (isChoice(choice)) return choice;
      } catch {
        // Nothing chosen yet, or the file does not hold an object.
      }
      return fallback;
    },
    async write(choice: T): Promise<void> {
      try {
        await writeFile(file(), JSON.stringify({ [key]: choice }));
      } catch (cause) {
        // The choice still holds until the app quits.
        log(`${name} could not be kept: ${String(cause)}`);
      }
    },
  };
}
