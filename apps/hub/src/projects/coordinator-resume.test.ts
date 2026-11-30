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
}) {
  let coordinatorSelects = 0;
  const db = {
    select: () => ({
      from: (table: unknown) => {
        if (table === projectCoordinator) {
          coordinatorSelects += 1;
          const call = coordinatorSelects;
          return {
            innerJoin: () => ({
              where: () => {
                if (call === 1) {
                  return Promise.resolve(options.bound ? [options.bound] : []);
                }
                return {
                  orderBy: () => Promise.resolve([]),
                };
              },
            }),
          };
        }
        if (table === workflowRunDispatch) {
          return {
            where: () => ({
              limit: () =>
                Promise.resolve(options.alreadyMailed ? [{ id: "d1" }] : []),
            }),
          };
        }
        if (table === settingsRecord) {
          return {
            where: () =>
              Promise.resolve(
                options.preferences === undefined
                  ? []
                  : [
                      {
                        fields: {
                          ...defaultSettings(),
                          preferences: {
                            value: options.preferences,
                            version: 1,
                          },
                        },
                      },
                    ],
              ),
          };
        }
        throw new Error(`Unexpected table select in test: ${String(table)}`);
      },
    }),
  };
  return db as unknown as DB["db"];
}

async function sendMail(
  db: DB["db"],
  content: string,
): Promise<{ content: string }> {
  let received: { content: string } | undefined;
  const app = new Hono();
  app.use(
    "/api/tenants/:tenantId/workflows/runs/:runId/mail",
    createCoordinatorResumeContext({
      db,
      runs: {} as WorkflowRunReader,
      repoStore: {} as RepoStore,
      pluginHint: "off",
      artifacts: {
        list: async () => {
          throw new Error(
            "artifacts.list should not be called without prior runs",
          );
        },
      },
    }),
  );
  app.post("/api/tenants/:tenantId/workflows/runs/:runId/mail", async (c) => {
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
  if (!received) throw new Error("Handler did not receive mail body");
  return received;
}

test("delivers preferenceGuidance on turn 1 for every questions preference mode", async () => {
  const cases = [
    {
      preferences: { questions: "every_decision" },
      expected:
        "Questions: Every decision. Walk through each open decision with the person, one at a time.",
    },
    {
      preferences: null,
      expected:
        "Questions: Only essentials. Ask only what you cannot reasonably decide, and record the rest as assumptions they can correct.",
    },
    {
      preferences: { questions: "decide_for_me" },
      expected:
        "Questions: Decide for me. The person has handed you the decisions: ask nothing, make the calls, and record them as assumptions they can correct.",
    },
  ] as const;

  for (const { preferences, expected } of cases) {
    const db = fakeDb({
      bound: { projectId: "p1", principalId: "u1" },
      alreadyMailed: false,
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

test("does not re-inject preferenceGuidance after the run's first mail", async () => {
  const db = fakeDb({
    bound: { projectId: "p1", principalId: "u1" },
    alreadyMailed: true,
    preferences: { questions: "every_decision" },
  });
  const delivered = await sendMail(db, "Sounds good");
  expect(delivered.content).toBe("Sounds good");
});

test("leaves mail to an unbound run untouched", async () => {
  const db = fakeDb({});
  const delivered = await sendMail(db, "Hello");
  expect(delivered.content).toBe("Hello");
});
