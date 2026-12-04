import { expect, test } from "bun:test";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const STARTER = join(import.meta.dir, "../../../plugins/coder/starter");
const AMBIENT_GLOBALS_TEST = `import { expect, test } from "bun:test";
test("sees Bun's ambient globals", () => {
  expect(typeof console.log).toBe("function");
  expect(typeof process.env.HOME).toBe("string");
});
`;
const CLIENT_SOURCE = `addEventListener("storage", (e) => e.key);
window.addEventListener("storage", (e) => e.key);
`;

test("a coder's bun test typechecks in the web-app starter's client, server and shared package, and so does browser code in the client", async () => {
  const app = await mkdtemp(join(tmpdir(), "starter-client-tests-"));
  try {
    await cp(STARTER, app, {
      recursive: true,
      filter: (source) => basename(source) !== "node_modules",
    });
    const install = Bun.spawnSync(["bun", "install", "--frozen-lockfile"], {
      cwd: app,
    });
    expect(install.exitCode).toBe(0);
    await writeFile(join(app, "client/src/storage.ts"), CLIENT_SOURCE);
    for (const workspace of ["client", "server", "packages/shared"]) {
      await writeFile(
        join(app, workspace, "src/ambient-globals.test.ts"),
        AMBIENT_GLOBALS_TEST,
      );
      const typecheck = Bun.spawnSync(["bun", "run", "typecheck"], {
        cwd: join(app, workspace),
      });
      expect(`${workspace}: ${typecheck.stdout.toString()}`).toBe(
        `${workspace}: `,
      );
      expect(typecheck.exitCode).toBe(0);
    }
  } finally {
    await rm(app, { recursive: true, force: true });
  }
}, 300_000);
