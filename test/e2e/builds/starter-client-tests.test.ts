import { expect, test } from "bun:test";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const STARTER = join(import.meta.dir, "../../../plugins/coder/starter");
const CLIENT_TEST = `import { expect, test } from "bun:test";
test("adds", () => expect(1 + 1).toBe(2));
`;

test("a coder's bun test in the web-app starter's client typechecks", async () => {
  const app = await mkdtemp(join(tmpdir(), "starter-client-tests-"));
  try {
    await cp(STARTER, app, {
      recursive: true,
      filter: (source) => basename(source) !== "node_modules",
    });
    await writeFile(join(app, "client/src/sum.test.ts"), CLIENT_TEST);
    const install = Bun.spawnSync(["bun", "install", "--frozen-lockfile"], {
      cwd: app,
    });
    expect(install.exitCode).toBe(0);
    const typecheck = Bun.spawnSync(["bun", "run", "typecheck"], {
      cwd: join(app, "client"),
    });
    expect(typecheck.stdout.toString()).toBe("");
    expect(typecheck.exitCode).toBe(0);
  } finally {
    await rm(app, { recursive: true, force: true });
  }
}, 300_000);
