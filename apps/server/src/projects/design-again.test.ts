import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actionSteps } from "@corbits-builder/plan";
import { setPlanCommand } from "../coordinator/command-handlers.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { isReady, readiness, standingOf } from "../plugins/facts.ts";
import { need } from "./shared.ts";
import { openTestSession } from "./session-mbt-harness.ts";

let forwarder: Forwarder;
let dataDirectory: string;

beforeAll(async () => {
  await migrate();
  dataDirectory = await mkdtemp(join(tmpdir(), "builder-design-again-"));
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});

afterAll(async () => {
  forwarder.stop();
  await rm(dataDirectory, { recursive: true, force: true });
});

test("design steps added for a second form factor run again before the coder does", async () => {
  const { session } = await openTestSession({
    projectId: "proj-design-again",
    dataDirectory,
    forwarder,
  });
  const design = async (title: string, step: string) => {
    await session.project.file(
      { kind: "design_option", title, content: `# ${title}` },
      { step },
    );
  };
  const approve = async (title: string) => {
    const filed = await session.project.file({
      kind: "design",
      title,
      content: `# ${title}`,
    });
    await session.project.approve(filed.artifactId, filed.version, "screen");
  };
  const show = (when: string) => {
    const rows = actionSteps(session.planSteps()).map(
      ({ title, state }) => `${title}=${state}`,
    );
    console.log(`S5 ${when}: ${rows.join(", ")}`);
    return Object.fromEntries(
      actionSteps(session.planSteps()).map(({ title, state }) => [
        title,
        state,
      ]),
    );
  };
  // What builder execute coder change asks before it starts the coder.
  const coderMayStart = () => {
    const steps = session.planSteps();
    const open = actionSteps(steps).filter(
      ({ plugin, action, finished }) =>
        plugin === "coder" && action === "change" && !finished,
    );
    const state = session.facts();
    const ready = isReady(
      readiness(
        need(CATALOG.action("coder", "change")),
        state,
        open,
        standingOf(steps),
      ),
    );
    console.log("S5 coder may start:", ready);
    return ready;
  };
  try {
    await design("Web look", "s-web");
    await approve("Web look");
    await session.project.file({
      kind: "app",
      title: "App",
      content: JSON.stringify({ files: { "index.html": "WEB" } }),
    });
    await Bun.sleep(5);
    const set = await setPlanCommand(session, {
      steps: [
        {
          id: "phone-mockup",
          title: "Phone design",
          plugin: "designer",
          action: "mockup",
        },
        {
          id: "phone-review",
          title: "Phone review",
          plugin: "designer",
          action: "review",
        },
        {
          id: "phone-build",
          title: "Phone build",
          plugin: "coder",
          action: "change",
        },
      ],
    });
    expect(set.isError).toBeUndefined();
    expect(show("steps added")).toEqual({
      "Phone design": "not_started",
      "Phone review": "not_started",
      "Phone build": "not_started",
    });
    expect(coderMayStart()).toBe(false);
    await Bun.sleep(5);
    await design("Phone look", "phone-mockup");
    expect(show("phone design filed")["Phone review"]).toBe("not_started");
    expect(coderMayStart()).toBe(false);
    await Bun.sleep(5);
    await approve("Phone look");
    expect(show("phone design approved")["Phone review"]).toBe("done");
    expect(coderMayStart()).toBe(true);
    console.log(
      "S5 designs kept:",
      JSON.stringify(
        session.project.data.artifacts.map((a) => [
          a.kind,
          a.title,
          a.versions.length,
        ]),
      ),
    );
  } finally {
    await session.close();
  }
});
