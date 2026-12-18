import { afterEach, expect, test } from "bun:test";
import { SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace-base";
import { version } from "../../package.json";
import { createRunExport } from "./run-export.ts";
import type { RunEvent } from "@corbits-builder/run-control";
import { createRunSpans } from "./run-spans.ts";

const resourceAttributes = process.env.OTEL_RESOURCE_ATTRIBUTES;
afterEach(() => {
  if (resourceAttributes === undefined)
    delete process.env.OTEL_RESOURCE_ATTRIBUTES;
  else process.env.OTEL_RESOURCE_ATTRIBUTES = resourceAttributes;
});

test("children exported before their turn share its trace and parent id", async () => {
  process.env.OTEL_RESOURCE_ATTRIBUTES = "service.version=from-the-environment";
  const exporter = new InMemorySpanExporter();
  exporter.shutdown = async () => {};
  const output = createRunExport({}, exporter);
  expect(output).toBeDefined();
  if (!output) throw new Error("Exporter was not created");
  const tracker = createRunSpans({ captureContent: false });
  const context = { projectId: "project" };
  const at = (ms: number) => new Date(ms).toISOString();
  const events: RunEvent[] = [
    { kind: "message", seq: 1, at: at(100), inputId: "in" },
    {
      kind: "tool-issued",
      seq: 2,
      at: at(101),
      callId: "call",
      name: "tool",
      arguments: {},
    },
    {
      kind: "tool-settled",
      seq: 3,
      at: at(102),
      callId: "call",
      content: "done",
    },
    { kind: "inference-issued", seq: 4, at: at(103), intentId: "i1" },
  ];
  for (const event of events)
    output.send(tracker.accept("run", context, event));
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
