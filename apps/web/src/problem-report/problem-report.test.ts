import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test } from "bun:test";
import { keys } from "../queries/keys.ts";
import {
  collectSummary,
  errorMessageFromEvent,
  summarizeRunStep,
} from "./collect.ts";
import { redactString, redactValue } from "./redact.ts";
import { createShakeDetector } from "./shake.ts";

describe("problem-report", () => {
  test("redacts secrets, query params, and invite paths while keeping maxTokens", () => {
    const raw =
      "Bearer secretToken_123 https://app.local/invitations/tok_abc?token=s1&code=s2&key=s3&secret=s4&auth=s5&api_key=s6&refresh_token=s7&client_secret=s8 sk-ant-api03-abcdefghij- github_pat_11ABCDEF0123456789_abcdef0123456789 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.abcdefg- postgres://alice:p4ss@db/app";
    const cleaned = redactString(raw);
    expect(cleaned).not.toContain("secretToken_123");
    expect(cleaned).not.toContain("tok_abc");
    expect(cleaned).not.toContain("s1");
    expect(cleaned).not.toContain("s2");
    expect(cleaned).not.toContain("s3");
    expect(cleaned).not.toContain("s4");
    expect(cleaned).not.toContain("s5");
    expect(cleaned).not.toContain("s6");
    expect(cleaned).not.toContain("s7");
    expect(cleaned).not.toContain("s8");
    expect(cleaned).not.toContain("sk-ant-api03");
    expect(cleaned).not.toContain("github_pat_");
    expect(cleaned).not.toContain("eyJhbGci");
    expect(cleaned).not.toContain("p4ss");

    expect(
      redactValue({
        apiKey: "sk-1234567890abcdef",
        clientToken: "tok_client",
        inviteToken: "tok_invite",
        maxOutputTokens: 4096,
        maxTokens: 8192,
        password: "hidden",
      }),
    ).toEqual({
      apiKey: "[REDACTED]",
      clientToken: "[REDACTED]",
      inviteToken: "[REDACTED]",
      maxOutputTokens: 4096,
      maxTokens: 8192,
      password: "[REDACTED]",
    });
  });

  test("summarizeRunStep allowlists metadata and drops raw arguments and results", () => {
    const meta = summarizeRunStep({
      arguments: { content: "SECRET_BODY", path: "/app/a.ts" },
      at: 1234,
      callId: "call-1",
      name: "write_file",
      result: { content: "FULL_RESULT_BODY", isError: false },
    });
    expect(meta).toEqual({
      argumentKeys: ["content", "path"],
      at: 1234,
      callId: "call-1",
      isError: false,
      name: "write_file",
    });
    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain("SECRET_BODY");
    expect(serialized).not.toContain("FULL_RESULT_BODY");
  });

  test("shake detector fires on 4 rapid reversals and ignores slow moves", () => {
    let fires = 0;
    const detector = createShakeDetector(() => {
      fires += 1;
    });
    const slow: [number, number][] = [
      [100, 0],
      [250, 700],
      [100, 1400],
      [250, 2100],
      [100, 2800],
    ];
    for (const [x, ts] of slow) detector.feed(x, ts);
    expect(fires).toBe(0);

    const drift: [number, number][] = [
      [100, 10000],
      [200, 10500],
      [155, 10540],
      [255, 11040],
      [210, 11080],
      [310, 11580],
      [170, 11630],
    ];
    for (const [x, ts] of drift) detector.feed(x, ts);
    expect(fires).toBe(0);

    const rapid: [number, number][] = [
      [100, 13000],
      [250, 13050],
      [100, 13100],
      [250, 13150],
      [100, 13200],
      [250, 13250],
    ];
    for (const [x, ts] of rapid) detector.feed(x, ts);
    expect(fires).toBe(1);

    detector.reset();
    for (const [x, ts] of rapid) detector.feed(x, ts + 500);
    expect(fires).toBe(1);
  });

  test("ErrorEvent with error: null preserves event.message", () => {
    expect(
      errorMessageFromEvent({ error: null, message: "Script error." }),
    ).toBe("Script error.");
    expect(
      errorMessageFromEvent({ error: new Error("Boom"), message: "Fallback" }),
    ).toBe("Boom");
  });

  test("redactValue keeps shared DAG references intact while marking true cycles", () => {
    const shared = { label: "ok", secret: "hidden" };
    expect(redactValue({ a: shared, b: shared })).toEqual({
      a: { label: "ok", secret: "[REDACTED]" },
      b: { label: "ok", secret: "[REDACTED]" },
    });

    const cycle: Record<string, unknown> = { label: "root" };
    cycle.self = cycle;
    expect(redactValue(cycle)).toEqual({
      label: "root",
      self: "[Circular]",
    });
  });

  test("collectSummary counts only open questions and uses isApproved for artifact status", () => {
    const client = new QueryClient();
    client.setQueryData(keys.projectRoom.of("proj-1"), {
      artifacts: [
        { approvedVersion: 1, kind: "product_requirements", version: 2 },
        {
          approvedVersion: 1,
          kind: "build_plan",
          version: 2,
          writtenFor: {
            at: "2026-01-01T00:00:00Z",
            step: "plan",
            version: 2,
          },
        },
      ],
      conversation: {
        questions: [
          { status: "open" },
          { status: "answered" },
          { status: "closed" },
        ],
      },
    });

    const summary = collectSummary(client, "proj-1", "2026-01-01T00:00:00Z");
    expect(summary).toContain("- Open questions: 1");
    expect(summary).toContain("- product_requirements (v2, approved)");
    expect(summary).toContain("- build_plan (v2, draft)");
  });
});
