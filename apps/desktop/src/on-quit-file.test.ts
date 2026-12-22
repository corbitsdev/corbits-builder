import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOnQuit, writeOnQuit } from "./on-quit-file.ts";

test("Builder asks until a choice is kept, and asks again when what was kept is not a choice", async () => {
  const folder = await mkdtemp(join(tmpdir(), "on-quit-"));
  try {
    expect(readOnQuit(folder)).toBe("ask");
    await writeOnQuit(folder, "keep");
    expect(readOnQuit(folder)).toBe("keep");
    await writeOnQuit(folder, "quit");
    expect(readOnQuit(folder)).toBe("quit");
    await writeFile(join(folder, "on-quit.json"), '{"onQuit":"later"}');
    expect(readOnQuit(folder)).toBe("ask");
  } finally {
    await rm(folder, { recursive: true });
  }
});
