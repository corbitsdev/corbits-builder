import { expect, test } from "bun:test";
import { workflowRun, workflowRunLaunchSpec } from "@intx/db/schema";
import { eq, inArray } from "drizzle-orm";
import { startInProcessHub } from "./support/in-process-hub.ts";

test("archiving a project cancels only its live specialist runs", async () => {
  const hub = await startInProcessHub();
  try {
    const project = await hub.seedProject("Archived");
    const other = await hub.seedProject("Active");
    const running = await hub.seedRun(project.person, "designer", true);
    const deployed = await hub.seedRun(project.person, "writer", true);
    const ended = await hub.seedRun(project.person, "writer");
    const coordinator = await hub.seedRun(project.person, "coordinator", true);
    const crossTenant = await hub.seedRun(other.person, "writer", true);
    await hub.db
      .update(workflowRun)
      .set({ status: "deployed" })
      .where(eq(workflowRun.id, deployed.id));
    await hub.db
      .update(workflowRunLaunchSpec)
      .set({
        frozenApprovalBundle: {
          projection: {
            steps: { work: { agent: { tags: { "writer.version": "1" } } } },
          },
        },
      })
      .where(eq(workflowRunLaunchSpec.anchorRunId, deployed.id));

    await hub.call("POST", `${project.path}/archive`);

    const runs = [running, deployed, ended, coordinator, crossTenant];
    const rows = await hub.db
      .select({
        id: workflowRun.id,
        reason: workflowRun.cancellationReason,
        requestedAt: workflowRun.cancellationRequestedAt,
      })
      .from(workflowRun)
      .where(
        inArray(
          workflowRun.id,
          runs.map(({ id }) => id),
        ),
      );
    expect(rows).toHaveLength(runs.length);
    const cancelled = rows.filter(({ requestedAt }) => requestedAt !== null);
    expect(new Set(cancelled.map(({ id }) => id))).toEqual(
      new Set([running.id, deployed.id]),
    );
    expect(cancelled.map(({ reason }) => reason)).toEqual([
      "project_archived",
      "project_archived",
    ]);
  } finally {
    await hub.close();
  }
});
