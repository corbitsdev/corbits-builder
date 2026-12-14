// The wire contract: each scenario in test/fixtures/wire/ is replayed against the hub, and what the
// web reads is compared with the recording (support/wire-compare.ts says what is compared and what
// is normalised, and why).
//
// Each scenario runs in a database of its own on PG_TEST_URL's server, dropped afterwards.
// `tool-approvals` runs the coder's package installs and checks, so it also needs the sandbox and
// the npm registry, and skips where the sandbox's dependencies are missing, as the hub would refuse;
// in CI, which installs them, it runs regardless, so a missing dependency fails it.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { PG_TEST_URL } from "./support/database.ts";
import { fixturePluginFolder } from "./support/fixture-plugin.ts";
import { compareScenario } from "./support/wire-compare.ts";

const ROOT = resolve(import.meta.dir, "../..");
const REPLAY = join(import.meta.dir, "support/wire-replay.ts");
// The ripgrep the hub's sandbox is given, resolved as the hub resolves it.
const { rgPath } = (await import(
  Bun.resolveSync("@vscode/ripgrep", join(ROOT, "apps/hub"))
)) as { rgPath: string };
const SANDBOXED =
  process.env.CI !== undefined ||
  (SandboxManager.isSupportedPlatform() &&
    SandboxManager.checkDependencies({ command: rgPath }).errors.length === 0);
const SCENARIOS: readonly { name: string; sandbox?: true }[] = [
  { name: "coordinator-turn" },
  { name: "question-answered" },
  { name: "specialist-delegated" },
  { name: "specialist-model-failure" },
  { name: "screen-rerun-credential" },
  { name: "tool-approvals", sandbox: true },
];
const REPLAY_TIMEOUT_MS = 360_000;

/** Runs the replay of one scenario in a process of its own; the reason it stopped, if it failed. */
async function replay(
  scenario: string,
  out: string,
): Promise<string | undefined> {
  const child = Bun.spawn(["bun", REPLAY, scenario, out], {
    cwd: ROOT,
    env: process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => child.kill("SIGTERM"), REPLAY_TIMEOUT_MS);
  const [stderr, code] = await Promise.all([
    new Response(child.stderr).text(),
    child.exited,
    new Response(child.stdout).text(),
  ]);
  clearTimeout(timer);
  if (code === 0) return undefined;
  // The error is the last thing the replay writes; the hub's own log lines come before it.
  const lines = stderr.trim().split("\n");
  const at = lines.findLastIndex((line) => /^error: |^\s*\d+ \|/.test(line));
  return (
    lines.slice(Math.max(0, at - 1), at + 12).join("\n") ||
    `exit ${String(code)}`
  );
}

describe.skipIf(PG_TEST_URL === undefined)("the wire contract", () => {
  for (const { name: scenario, sandbox } of SCENARIOS)
    test.skipIf(sandbox === true && !SANDBOXED)(
      scenario,
      async () => {
        const out = await mkdtemp(join(tmpdir(), `wire-${scenario}-`));
        try {
          const failure = await replay(scenario, out);
          const replayed = failure === undefined ? out : join(out, "failed");
          const differences = [
            ...(failure === undefined
              ? []
              : [`the replay stopped: ${failure}`]),
            ...((await Bun.file(
              join(replayed, "conversation-events.json"),
            ).exists())
              ? await compareScenario(
                  join(ROOT, "test/fixtures/wire", scenario),
                  replayed,
                  failure !== undefined,
                )
              : []),
          ];
          expect(differences).toEqual([]);
        } finally {
          await rm(out, { recursive: true, force: true });
          // A replay killed before it cleaned up leaves its fixture plugin, which every later hub
          // in the tree would load.
          if (scenario === "screen-rerun-credential")
            await rm(fixturePluginFolder("keyholder"), {
              recursive: true,
              force: true,
            });
        }
      },
      REPLAY_TIMEOUT_MS + 30_000,
    );
});
