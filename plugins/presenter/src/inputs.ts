import { join } from "node:path";
import { defineWorkspaceInputs } from "@corbits-builder/plugin";

// The agent's sandbox cannot read this repository, so the deck script goes into its workspace as
// one bundled file. It is built once per server process.
let bundled: Promise<string> | undefined;

async function bundle() {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "deck.ts")],
    target: "bun",
  });
  if (!built.success)
    throw new Error(
      `The deck script did not build:\n${built.logs.map((entry) => entry.message).join("\n")}`,
    );
  const [output] = built.outputs;
  if (output === undefined) throw new Error("The deck script built no file.");
  return output.text();
}

export default defineWorkspaceInputs(async () => {
  bundled ??= bundle();
  try {
    return { "deck.js": await bundled };
  } catch (error) {
    bundled = undefined;
    throw error;
  }
});
