import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { DB } from "@intx/db";
import { workflowRunDispatch } from "@intx/db/schema";
import type { RepoStore, WorkflowRunReader } from "@intx/hub-sessions";
import { projectCoordinator, settingsRecord } from "../db/schema.ts";
import { withoutResumeContext } from "../config/resume.ts";
import { defaultSettings } from "../settings/policy.ts";
import { createCoordinatorResumeContext } from "./coordinator-resume.ts";

function fakeDb(options: {
  bound?: { projectId: string; principalId: string };
  alreadyMailed?: boolean;
  preferences?: Record<string, string> | null;
}): DB["db"] {
  let coordinatorSelects = 0;
  const rowsFor = (table: unknown) => {
    if (table === projectCoordinator) {
      coordinatorSelects += 1;
      const first = coordinatorSelects === 1;
      return {
        innerJoin: () => ({
          where: () =>
            first
              ? Promise.resolve(options.bound ? [options.bound] : [])
              : { orderBy: () => Promise.resolve([]) },
        }),
      };
    }
    if (table === workflowRunDispatch)
      return {
        where: () => ({
          limit: () =>
            Promise.resolve(options.alreadyMailed ? [{ id: "d1" }] : []),
        }),
      };
    if (table === settingsRecord)
      return {
        where: () =>
          Promise.resolve(
            options.preferences === undefined
              ? []
              : [
                  {
                    fields: {
                      ...defaultSettings(),
                      preferences: { value: options.preferences, version: 1 },
                    },
                  },
                ],
          ),
      };
    throw new Error(`Unexpected table select in test: ${String(table)}`);
  };
  return { select: () => ({ from: rowsFor }) } as unknown as DB["db"];
}

async function sendMail(db: DB["db"], content: string) {
  let received: { content: string } | undefined;
  const app = new Hono();
  const path = "/api/tenants/:tenantId/workflows/runs/:runId/mail";
  app.use(
    path,
    createCoordinatorResumeContext({
      db,
      runs: {} as WorkflowRunReader,
      repoStore: {} as RepoStore,
      pluginHint: "off",
      artifacts: {
        list: async () => {
          throw new Error("artifacts.list should not run without prior runs");
        },
      },
    }),
  );
  app.post(path, async (c) => {
    received = (await c.req.json()) as { content: string };
    return c.json({ ok: true });
  });
  const response = await app.fetch(
    new Request("http://localhost/api/tenants/t1/workflows/runs/r1/mail", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    }),
  );
  expect(response.status).toBe(200);
  return received!;
}

test("delivers preferenceGuidance on turn 1 for every questions mode and strips cleanly", async () => {
  const cases = [
    [{ questions: "every_decision" }, "Questions: Every decision."],
    [null, "Questions: Only essentials."],
    [{ questions: "decide_for_me" }, "Questions: Decide for me."],
  ] as const;
  for (const [preferences, expected] of cases) {
    const db = fakeDb({
      bound: { projectId: "p1", principalId: "u1" },
      preferences,
    });
    const delivered = await sendMail(db, "Build a weather app");
    expect(delivered.content).toContain(expected);
    expect(delivered.content).not.toContain(
      "continues from an earlier session",
    );
    expect(withoutResumeContext(delivered.content)).toBe("Build a weather app");
  }
});

test("skips preferenceGuidance after first mail or for unbound runs", async () => {
  const mailed = fakeDb({
    bound: { projectId: "p1", principalId: "u1" },
    alreadyMailed: true,
    preferences: { questions: "every_decision" },
  });
  expect((await sendMail(mailed, "Sounds good")).content).toBe("Sounds good");
  expect((await sendMail(fakeDb({}), "Hello")).content).toBe("Hello");
});
