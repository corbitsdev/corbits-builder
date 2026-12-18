import { afterAll, beforeAll, expect, test } from "bun:test";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

test("a private value reaches only someone who manages the project, and is unset to a reader", async () => {
  const { projectId, person, path } = await hub.seedProject("Kept");
  const keep = {
    link: "https://dash.example.com/claim?token=e2e-only-keep-token",
    until: "2026-11-18T12:00:00.000Z",
    place: "Example Host",
  };
  await hub.call("POST", `${path}/values`, {
    values: { "publish.keep": keep },
  });
  const keys = "keys=publish.keep,publish.release";

  expect(await hub.json(hub.call("GET", `${path}/values?${keys}`))).toEqual({
    values: { "publish.keep": keep, "publish.release": null },
  });
  const { cookie } = await hub.seedMember(person, projectId, ["read"]);
  const reader = { cookie };
  const read = hub.call("GET", `${path}/values?${keys}`, undefined, reader);
  expect(await hub.json(read)).toEqual({
    values: { "publish.keep": null, "publish.release": null },
  });
});

test("someone who manages the project clears a private value, and a reader may not", async () => {
  const { projectId, person, path } = await hub.seedProject("Cleared");
  const keep = {
    link: "https://dash.example.com/claim?token=e2e-only-keep-token",
    until: "2026-11-18T12:00:00.000Z",
    place: "Example Host",
  };
  await hub.call("POST", `${path}/values`, {
    values: { "publish.keep": keep },
  });
  const { cookie } = await hub.seedMember(person, projectId, ["read"]);
  const reader = { cookie };

  await expect(
    hub.call(
      "POST",
      `${path}/values`,
      { values: { "publish.keep": null } },
      reader,
    ),
  ).rejects.toThrow("HTTP 403");
  expect(
    await hub.json(
      hub.call("POST", `${path}/values`, { values: { "publish.keep": null } }),
    ),
  ).toEqual({ values: { "publish.keep": null } });
  expect(
    await hub.json(hub.call("GET", `${path}/values?keys=publish.keep`)),
  ).toEqual({ values: { "publish.keep": null } });
});
