import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { StoredPlan } from "@corbits-builder/schemas/plan";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

const build = {
  id: "build",
  title: "Write the manual",
  plugin: "writer",
  action: "write",
  input: {},
  askFirst: false,
  optional: true,
};

// A project with the build step on its plan, and the credentials its coordinator calls the hub with.
async function planned() {
  const seeded = await hub.seedProject("Plan");
  const { projectId, person, path } = seeded;
  const { headers: run } = await hub.seedCoordinator(seeded);
  await hub.call("PUT", `${path}/plan`, { steps: [build] });
  return {
    path,
    // A specialist's run for the build step that is still running.
    async working() {
      const writer = await hub.seedRun(person, "writer", true);
      await hub.db.execute(
        sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action, plan_step) values (${writer.id}, ${person.tenantId}, ${projectId}, 'writer', 'write', 'build')`,
      );
    },
    run,
  };
}

// The person's change to a step, which the hub stores and then mails to the coordinator; that run is
// not hosted here, so only the mail fails.
const personChanges = (change: Promise<Response>) =>
  expect(change).rejects.toThrow("run_mail_500");

const stored = async (path: string) =>
  (await hub.json<StoredPlan>(hub.call("GET", `${path}/plan`))).steps[0];

test("a coordinator's save keeps the person's ask me first and cannot drop the step it holds", async () => {
  const { path, run } = await planned();
  await personChanges(
    hub.call("POST", `${path}/plan/steps/build/ask-first`, { askFirst: true }),
  );

  await hub.call("PUT", `${path}/plan`, { steps: [build] }, run);
  expect(await stored(path)).toMatchObject({ id: "build", askFirst: true });
  await expect(
    hub.call("PUT", `${path}/plan`, { steps: [] }, run),
  ).rejects.toThrow("HTTP 409");
});

test("a person's decline is never lost to a coordinator's save made at the same time", async () => {
  const { path, run } = await planned();
  // The decline starts a little later each round, so that some round lands it between the save's
  // read of the plan and its write.
  const decline = async (delay: number) => {
    await Bun.sleep(delay);
    await personChanges(hub.call("POST", `${path}/plan/steps/build/decline`));
  };
  for (let round = 0; round < 40; round++) {
    await Promise.all([
      decline(round % 20),
      hub.call("PUT", `${path}/plan`, { steps: [build] }, run),
    ]);
    expect(await stored(path)).toHaveProperty("declined");
    await personChanges(hub.call("POST", `${path}/plan/steps/build/undecline`));
  }
});

test("a step that is running cannot be declined", async () => {
  const { path, working } = await planned();
  await working();
  expect(await stored(path)).toMatchObject({ id: "build", state: "running" });

  await expect(
    hub.call("POST", `${path}/plan/steps/build/decline`),
  ).rejects.toThrow("HTTP 409");
  expect(await stored(path)).not.toHaveProperty("declined");
});

test("a cancelled step can no longer be declined or set to ask first", async () => {
  const { path } = await planned();
  const cancelled = { by: "person", at: new Date(0).toISOString() };
  await hub.call("PUT", `${path}/plan`, { steps: [{ ...build, cancelled }] });
  await expect(
    hub.call("POST", `${path}/plan/steps/build/decline`),
  ).rejects.toThrow("HTTP 409");
  await expect(
    hub.call("POST", `${path}/plan/steps/build/ask-first`, { askFirst: true }),
  ).rejects.toThrow("HTTP 409");
  expect(await stored(path)).not.toHaveProperty("declined");
});
