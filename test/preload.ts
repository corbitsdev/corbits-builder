import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (!process.env["BUILDER_DB_PATH"] && !process.env["BUILDER_DATA"]) {
  const dir = mkdtempSync(join(tmpdir(), "builder-test-"));
  process.env["BUILDER_DATA"] = dir;
  process.env["BUILDER_DB_PATH"] = join(dir, "builder.db");
  process.once("exit", () => {
    rmSync(dir, { recursive: true, force: true });
  });
}
