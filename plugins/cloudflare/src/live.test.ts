import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

const LIVE = join(import.meta.dir, "..", "skills", "cloudflare", "live.ts");

// Cloudflare answering that the saved version 3 serves, and an app address whose root answers as
// each path says.
const api = (result: unknown) => Response.json({ success: true, result });
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/deployments"))
      return api({
        deployments: [{ versions: [{ version_id: "v", percentage: 100 }] }],
      });
    if (pathname.endsWith("/versions/v"))
      return api({
        resources: { bindings: [{ name: "BUILDER_VERSION", text: "3" }] },
      });
    const page = (type: string | null, status = 200) =>
      // Bytes, because Bun gives a text body a text/plain type of its own.
      new Response(new TextEncoder().encode("<!doctype html>"), {
        status,
        headers: type === null ? {} : { "content-type": type },
      });
    if (pathname === "/html") return page("text/html");
    if (pathname === "/html-utf8") return page("Text/HTML; charset=utf-8");
    if (pathname === "/octet") return page("application/octet-stream");
    if (pathname === "/htmlx") return page("text/htmlx");
    if (pathname === "/redirect")
      return new Response(null, {
        status: 302,
        headers: { location: "/html" },
      });
    return new Response("missing", { status: 404 });
  },
});
afterAll(() => server.stop(true));
beforeAll(() => expect(server.port).toBeGreaterThan(0));

async function live(path: string) {
  const origin = `http://127.0.0.1:${String(server.port)}`;
  const run = Bun.spawn(
    ["bun", LIVE, origin, "acc", "app", "3", `${origin}${path}`],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [out, code] = await Promise.all([
    new Response(run.stdout).text(),
    run.exited,
  ]);
  return { out, code };
}

test("an app address passes only as exactly text/html, with or without parameters", async () => {
  for (const path of ["/html", "/html-utf8"]) {
    const { out, code } = await live(path);
    expect({ path, code }).toEqual({ path, code: 0 });
    expect(out).toContain("LIVE: Cloudflare serves the saved version 3");
  }
  for (const [path, said] of [
    ["/octet", "application/octet-stream"],
    ["/htmlx", "text/htmlx"],
  ] as const) {
    const { out, code } = await live(path);
    expect({ path, code }).toEqual({ path, code: 1 });
    expect(out).toContain(`NOT LIVE`);
    expect(out).toContain(said);
  }
});

test("a redirect or a 404 at the app address keeps its earlier verdict", async () => {
  expect((await live("/redirect")).code).toBe(0);
  const missing = await live("/nothing");
  expect(missing.code).toBe(1);
  expect(missing.out).toContain("answers 404");
});
