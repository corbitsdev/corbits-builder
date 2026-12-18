import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sandboxHub } from "./sandbox-hub.ts";

let workspace: string;
beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "sandbox-hub-"));
});
afterEach(() => rmSync(workspace, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  const at = join(workspace, path);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, text);
};
const production = (install: string, build: string) => ({
  "stack.production": {
    install,
    build,
    start: "bun run start",
    port: "PORT",
    data: [],
  },
});
const hub = (values: Record<string, unknown> = {}) =>
  sandboxHub({ workspace, version: 7, values });

test("the saved app is .inputs/app at the version the prompt gives, and none while the folder is missing", async () => {
  expect(await hub().source()).toBeUndefined();
  write(".inputs/app/wrangler.jsonc", "{}");
  write(".inputs/app/server/index.ts", "x");
  const source = await hub().source();
  expect(source?.version).toBe("7");
  expect([...(source?.files.keys() ?? [])].sort()).toEqual([
    "server/index.ts",
    "wrangler.jsonc",
  ]);
});

test("a build runs install and build in a copy and answers only the paths asked for", async () => {
  write(".inputs/app/wrangler.jsonc", "{}");
  const built = await hub(
    production(
      "true",
      "mkdir -p dist/assets && echo hi >dist/index.html && echo js >dist/assets/a.js",
    ),
  ).build(["dist"]);
  if ("refused" in built) throw new Error(built.refused);
  expect([...built.files.keys()].sort()).toEqual([
    "dist/assets/a.js",
    "dist/index.html",
  ]);
  // The saved app is untouched.
  expect(() =>
    readFileSync(join(workspace, ".inputs/app/dist/index.html")),
  ).toThrow();
});

test("a build says why it was refused", async () => {
  write(".inputs/app/wrangler.jsonc", "{}");
  const refused = async (values: Record<string, unknown>, paths = ["dist"]) =>
    (await hub(values).build(paths)) as { refused: string };
  expect((await refused({})).refused).toBe("stack_production_missing");
  expect((await refused(production("false", "true"))).refused).toBe(
    "install_failed",
  );
  expect((await refused(production("true", "false"))).refused).toBe(
    "build_failed",
  );
  expect((await refused(production("true", "true"))).refused).toBe(
    "build_path_missing",
  );
  expect(
    (await refused(production("true", "mkdir d && ln -s d dist"))).refused,
  ).toBe("build_path_is_link");
});

test("a recorded release holds its version as a number in out/values.json and as text for the publish", async () => {
  const project = hub();
  await project.record({
    "publish.release": {
      target: "cloudflare",
      url: "https://app.x.workers.dev/",
      version: "7",
      at: "2026-11-18T10:00:00.000Z",
    },
    "cloudflare.terms": null,
  });
  const saved = JSON.parse(
    readFileSync(join(workspace, "out/values.json"), "utf8"),
  );
  expect(saved["publish.release"].version).toBe(7);
  expect(saved["cloudflare.terms"]).toBeNull();
  const read = await project.values(["publish.release"]);
  expect((read["publish.release"] as { version: string }).version).toBe("7");
});

test("the given values read back with a release's version as text, and unset values as null", async () => {
  const project = hub({
    "publish.release": { target: "cloudflare", version: 3 },
  });
  expect(await project.values(["publish.release", "cloudflare.site"])).toEqual({
    "publish.release": { target: "cloudflare", version: "3" },
    "cloudflare.site": null,
  });
});

test("the link to keep a temporary account is never written, and clearing it is", async () => {
  write("out/values.json", JSON.stringify({ other: 1 }));
  const project = hub();
  await project.record({
    "publish.keep": {
      link: "https://held-by-builder.invalid/",
      until: "x",
      place: "Cloudflare",
    },
    "cloudflare.site": { account: "a" },
  });
  const first = JSON.parse(
    readFileSync(join(workspace, "out/values.json"), "utf8"),
  );
  expect(first).toEqual({ other: 1, "cloudflare.site": { account: "a" } });
  await project.record({ "publish.keep": null });
  const second = JSON.parse(
    readFileSync(join(workspace, "out/values.json"), "utf8"),
  );
  expect(second["publish.keep"]).toBeNull();
});

test("the sandbox cannot save the publish folder into the app", async () => {
  expect(await hub().saveFolder({ "README.md": "x" })).toEqual({
    refused: "folder_not_writable",
  });
});
