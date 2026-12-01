import { afterEach, expect, test } from "bun:test";
import { SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace-base";
import { version } from "../../package.json";
import { createRunExport, toOtlpTracesJson } from "./run-export.ts";
import { createRunSpans, type FinishedSpan } from "./run-spans.ts";

const resourceAttributes = process.env.OTEL_RESOURCE_ATTRIBUTES;
afterEach(() => {
  if (resourceAttributes === undefined)
    delete process.env.OTEL_RESOURCE_ATTRIBUTES;
  else process.env.OTEL_RESOURCE_ATTRIBUTES = resourceAttributes;
});

test("OTLP JSON preserves SDK identities, parentage, timestamps and typed attributes", async () => {
  const root: FinishedSpan = {
    traceKey: "turn-a",
    key: "turn",
    name: "turn",
    kind: "turn",
    startTime: 1_800_000_000_123,
    endTime: 1_800_000_000_124.5,
    attributes: { text: "value", count: 42, ratio: 0.5, enabled: false },
  };
  const child: FinishedSpan = {
    ...root,
    key: "tool:call",
    parentKey: root.key,
    kind: "tool",
    error: "",
  };
  const records = [child, root, { ...root, traceKey: "turn-b" }];
  const before = structuredClone(records);
  const exporter = new InMemorySpanExporter();
  exporter.shutdown = async () => {};
  const output = createRunExport(
    { OTEL_SERVICE_NAME: "test-service" },
    exporter,
  )!;
  output.send(records);
  await output.shutdown();
  const json = toOtlpTracesJson(records, "test-service");
  expect(JSON.parse(JSON.stringify(json))).toMatchObject({
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: "test-service" } },
            { key: "service.version", value: { stringValue: version } },
          ],
        },
      },
    ],
  });
  const resource = json.resourceSpans[0]!;
  expect(resource.scopeSpans).toHaveLength(1);
  const spans = resource.scopeSpans[0]!.spans;
  expect(spans).toHaveLength(records.length);
  for (const [index, span] of spans.entries()) {
    const sdk = exporter.getFinishedSpans()[index]!;
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(span.traceId).toBe(sdk.spanContext().traceId);
    expect(span.spanId).toBe(sdk.spanContext().spanId);
    expect(span.parentSpanId).toBe(sdk.parentSpanContext?.spanId);
    expect(span.name).toBe(sdk.name);
    expect(span.status).toEqual(sdk.status);
    expect(span.startTimeUnixNano).toBe("1800000000123000000");
    expect(span.endTimeUnixNano).toBe("1800000000124500000");
    expect(span.attributes).toEqual([
      { key: "text", value: { stringValue: "value" } },
      { key: "count", value: { intValue: "42" } },
      { key: "ratio", value: { doubleValue: 0.5 } },
      { key: "enabled", value: { boolValue: false } },
    ]);
  }
  expect(spans[0]!.parentSpanId).toBe(spans[1]!.spanId);
  expect(spans[0]!.traceId).toBe(spans[1]!.traceId);
  expect(spans[2]!.traceId).not.toBe(spans[1]!.traceId);
  expect(spans[2]!.spanId).not.toBe(spans[1]!.spanId);
  expect(JSON.parse(JSON.stringify(spans[1]))).not.toHaveProperty(
    "parentSpanId",
  );
  expect(toOtlpTracesJson(records, "test-service")).toEqual(json);
  expect(records).toEqual(before);
});

test("an empty OTLP export still has a service and an empty span collection", () => {
  const json = toOtlpTracesJson([]);
  expect(json.resourceSpans).toHaveLength(1);
  const resource = json.resourceSpans[0]!;
  expect(resource.resource.attributes).toContainEqual({
    key: "service.name",
    value: { stringValue: expect.any(String) },
  });
  expect(resource.scopeSpans[0]!.spans).toEqual([]);
});

test("children exported before their turn share its trace and parent id", async () => {
  process.env.OTEL_RESOURCE_ATTRIBUTES = "service.version=from-the-environment";
  const exporter = new InMemorySpanExporter();
  exporter.shutdown = async () => {};
  const output = createRunExport({}, exporter);
  expect(output).toBeDefined();
  if (!output) throw new Error("Exporter was not created");
  const tracker = createRunSpans({ captureContent: false });
  const agent = {
    address: "run-step@example.com",
    runId: "run",
    projectId: "project",
    profile: "openai_default",
    packageVersion: "0.34.0-sha-12345678",
  };
  tracker.accept(
    agent.address,
    agent.runId,
    agent,
    {
      type: "message.run.started",
      seq: 1,
      data: { messageRunId: "turn-id", receivedAt: 1 },
    },
    100,
  );
  tracker.accept(
    agent.address,
    agent.runId,
    agent,
    {
      type: "tool.start",
      seq: 2,
      data: { call: { id: "call", name: "tool", arguments: {} } },
    },
    101,
  );
  output.send(
    tracker.accept(
      agent.address,
      agent.runId,
      agent,
      {
        type: "tool.done",
        seq: 3,
        data: { result: { callId: "call", content: "done" } },
      },
      102,
    ),
  );
  tracker.accept(
    agent.address,
    agent.runId,
    agent,
    {
      type: "inference.start",
      seq: 4,
      data: { model: "requested" },
    },
    103,
  );
  output.send(tracker.shutdown(104));
  await output.shutdown();
  const [child, model, turn] = exporter.getFinishedSpans();
  expect(exporter.getFinishedSpans()).toHaveLength(3);
  for (const span of [child, model]) {
    expect(span?.spanContext().traceId).toBe(turn?.spanContext().traceId);
    expect(span?.parentSpanContext?.spanId).toBe(turn?.spanContext().spanId);
  }
  expect(child?.spanContext().spanId).not.toBe(model?.spanContext().spanId);
  expect(model?.status.code).toBe(SpanStatusCode.ERROR);
  expect(turn?.status.code).toBe(SpanStatusCode.ERROR);
  expect(turn?.parentSpanContext).toBeUndefined();
  expect(turn?.resource.attributes["service.version"]).toBe(version);
});
