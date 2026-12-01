import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

test("a finished step stays done however many runs end after it", async () => {
  const { projectId, person, path } = await hub.seedProject("Plan");
  const finished = async (step: string | null) => {
    const run = await hub.seedRun(person, "writer");
    await hub.db.execute(
      sql`update workflow_run set status = 'completed', cancellation_reason = null where id = ${run.id}`,
    );
    await hub.db.execute(
      sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action, plan_step) values (${run.id}, ${person.tenantId}, ${projectId}, 'writer', 'review', ${step})`,
    );
  };
  const state = async () =>
    (
      await hub.json<{ steps: { state: string }[] }>(
        hub.call("GET", `${path}/plan`),
      )
    ).steps[0]?.state;

  await hub.call("PUT", `${path}/plan`, {
    steps: [
      {
        id: "review",
        title: "Review the manual",
        plugin: "writer",
        action: "review",
        input: {
          kind: "manual",
          instruction: "Check the manual reads well for a first-time reader.",
        },
        askFirst: false,
      },
    ],
  });
  await finished("review");
  expect(await state()).toBe("done");
  for (let each = 0; each < 11; each++) await finished(null);
  expect(await state()).toBe("done");
});

test("a step needs the person from when its run files a document until they approve it", async () => {
  const { projectId, person, path } = await hub.seedProject("Approval");
  const state = async () =>
    (
      await hub.json<{ steps: { state: string }[] }>(
        hub.call("GET", `${path}/plan`),
      )
    ).steps[0]?.state;
  await hub.call("PUT", `${path}/plan`, {
    steps: [
      {
        id: "requirements",
        title: "Write the requirements",
        plugin: "writer",
        action: "write-requirements",
        input: {},
        askFirst: false,
      },
      {
        id: "plan",
        title: "Write the build plan",
        plugin: "writer",
        action: "write-build-plan",
        input: {},
        askFirst: false,
        approval: { of: ["product_requirements"], when: "optional" },
      },
    ],
  });
  const run = await hub.seedRun(person, "writer");
  await hub.db.execute(
    sql`update workflow_run set status = 'completed', cancellation_reason = null where id = ${run.id}`,
  );
  await hub.db.execute(
    sql`insert into sb_run_action (run_id, tenant_id, project_id, plugin, action, plan_step) values (${run.id}, ${person.tenantId}, ${projectId}, 'writer', 'write-requirements', 'requirements')`,
  );
  const { artifact: filed } = await hub.json<{
    artifact: { artifactId: string; version: number; sha256: string };
  }>(
    hub.call("POST", `${path}/artifacts`, {
      kind: "product_requirements",
      title: "Requirements",
      content: "# Requirements",
    }),
  );
  // The store records a version's author as the principal that wrote it, here the step's run.
  await hub.db.execute(
    sql`update artifacts.artifact_version set author_id = ${run.principalId} where artifact_id = ${filed.artifactId}`,
  );
  expect(await state()).toBe("needs_you");

  await hub.db.execute(
    sql`insert into sb_artifact_import_approval (artifact_id, version, tenant_id, project_id, principal_id, kind, sha256) values (${filed.artifactId}, ${filed.version}, ${person.tenantId}, ${projectId}, ${person.principalId}, 'product_requirements', ${filed.sha256})`,
  );
  expect(await state()).toBe("done");
});
