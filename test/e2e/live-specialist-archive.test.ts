import { expect, test } from "bun:test";
import { startInProcessHub } from "./support/in-process-hub.ts";
import { runRecord } from "./support/runs.ts";

// No worker serves the in-process hub, so Core applies a cancel itself, at once, only to a run that
// has waited out its bound for an executor: its five-second start lease, then a cancel's five
// seconds. The live runs are left that long before the project is archived.
const UNSERVED_MS = 11_000;

test("archiving a project cancels its live runs and no other", async () => {
  const hub = await startInProcessHub();
  try {
    const project = await hub.seedProject("Archived");
    const other = await hub.seedProject("Active");
    const designer = await hub.seedRun(project.person, "designer", true);
    const writer = await hub.seedRun(project.person, "writer", true);
    const { runId: coordinator } = await hub.seedCoordinator(project);
    const crossTenant = await hub.seedRun(other.person, "writer", true);
    const seeded = performance.now();
    const ended = await hub.seedRun(project.person, "writer");
    await Bun.sleep(Math.max(0, seeded + UNSERVED_MS - performance.now()));

    await hub.call("POST", `${project.path}/archive`);

    const reasonOf = async (projectId: string, runId: string) =>
      (await runRecord(hub.services.runs, projectId, runId)).cancelReason;
    expect({
      designer: await reasonOf(project.projectId, designer.id),
      writer: await reasonOf(project.projectId, writer.id),
      coordinator: await reasonOf(project.projectId, coordinator),
      ended: await reasonOf(project.projectId, ended.id),
      crossTenant: await reasonOf(other.projectId, crossTenant.id),
    }).toEqual({
      designer: "project_archived",
      writer: "project_archived",
      coordinator: "project_archived",
      ended: "stopped",
      crossTenant: undefined,
    });
  } finally {
    await hub.close();
  }
}, 120_000);
