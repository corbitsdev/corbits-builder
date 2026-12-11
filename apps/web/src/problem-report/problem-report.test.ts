import { describe, expect, test } from "bun:test";
import { errorMessageFromEvent, summarizeRunStep } from "./collect.ts";
import { redactString, redactValue } from "./redact.ts";
import { createShakeDetector } from "./shake.ts";

describe("problem-report", () => {
  test("redacts secrets, query params, and invite paths while keeping maxTokens", () => {
    const raw =
      "Bearer secretToken_123 https://app.local/invitations/tok_abc?token=s1&code=s2&key=s3&secret=s4&auth=s5 sk-ant-api03-abcdefghijkl postgres://alice:p4ss@db/app";
    const cleaned = redactString(raw);
    expect(cleaned).not.toContain("secretToken_123");
    expect(cleaned).not.toContain("tok_abc");
    expect(cleaned).not.toContain("s1");
    expect(cleaned).not.toContain("s2");
    expect(cleaned).not.toContain("s3");
    expect(cleaned).not.toContain("s4");
    expect(cleaned).not.toContain("s5");
    expect(cleaned).not.toContain("sk-ant-api03");
    expect(cleaned).not.toContain("p4ss");

    expect(
      redactValue({
        apiKey: "sk-1234567890abcdef",
        maxOutputTokens: 4096,
        maxTokens: 8192,
        password: "hidden",
      }),
    ).toEqual({
      apiKey: "[REDACTED]",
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

    const rapid: [number, number][] = [
      [100, 3000],
      [250, 3050],
      [100, 3100],
      [250, 3150],
      [100, 3200],
      [250, 3250],
    ];
    for (const [x, ts] of rapid) detector.feed(x, ts);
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
});
