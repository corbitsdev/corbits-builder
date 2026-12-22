import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_APP_ICON, isAppIcon } from "../app-icon.ts";
import { keptChoice } from "./kept-choice.ts";

test("a choice is kept in its file, and the fallback stands in for what is not a choice", async () => {
  const folder = await mkdtemp(join(tmpdir(), "kept-choice-"));
  const logged: string[] = [];
  const at = (file: string) =>
    keptChoice({
      file: () => file,
      key: "icon",
      isChoice: isAppIcon,
      fallback: DEFAULT_APP_ICON,
      name: "The app icon",
      log: (line) => logged.push(line),
    });
  const file = join(folder, "app-icon.json");
  const kept = at(file);
  try {
    expect(kept.read()).toBe(DEFAULT_APP_ICON);
    await kept.write("whiteout");
    expect(await readFile(file, "utf8")).toBe('{"icon":"whiteout"}');
    expect(kept.read()).toBe("whiteout");
    for (const stored of ['{"icon":"neon"}', "null", '"whiteout"', "{"]) {
      await writeFile(file, stored);
      expect(kept.read()).toBe(DEFAULT_APP_ICON);
    }
    expect(logged).toEqual([]);
    await at(join(folder, "missing", "app-icon.json")).write("wireframe");
    expect(logged).toHaveLength(1);
  } finally {
    await rm(folder, { recursive: true });
  }
});
