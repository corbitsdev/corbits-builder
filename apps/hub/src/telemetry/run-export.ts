import { createHash } from "node:crypto";
import { ROOT_CONTEXT, trace, SpanStatusCode } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  BatchSpanProcessor,
  type SpanExporter,
} from "@opentelemetry/sdk-trace-base";
import {
  detectResources,
  envDetector,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { version } from "../../package.json";
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from "@opentelemetry/semantic-conventions";
import { getLogger } from "@intx/log";
import {
  createProductConfig,
  type ProductConfigEnvironment,
} from "../config/index.ts";
import type { HubEnvironment } from "../environment.ts";
import type { FinishedSpan } from "./run-spans.ts";

const log = getLogger(["corbits-builder", "telemetry"]);

// Ids are derived from the turn and span keys, so a child sent before its turn ends still names the
// right parent and no SDK span has to be kept open.
const hexId = (length: 16 | 32, ...parts: string[]) =>
  createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, length);

const unixNano = (milliseconds: number) =>
  (
    BigInt(Math.trunc(milliseconds)) * 1_000_000n +
    BigInt(Math.round((milliseconds % 1) * 1_000_000))
  ).toString();

export function toOtlpTracesJson(
  spans: FinishedSpan[],
  serviceName = createProductConfig({}).naming.productName,
) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: ATTR_SERVICE_NAME, value: { stringValue: serviceName } },
            { key: ATTR_SERVICE_VERSION, value: { stringValue: version } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "corbits-builder" },
            spans: spans.map((span) => {
              let parentSpanId: string | undefined;
              if (span.parentKey !== undefined)
                parentSpanId = hexId(16, span.traceKey, span.parentKey);
              let status: { code: SpanStatusCode; message?: string } = {
                code: SpanStatusCode.UNSET,
              };
              if (span.error !== undefined)
                status = { code: SpanStatusCode.ERROR, message: span.error };
              return {
                traceId: hexId(32, span.traceKey),
                spanId: hexId(16, span.traceKey, span.key),
                parentSpanId,
                name: span.name,
                startTimeUnixNano: unixNano(span.startTime),
                endTimeUnixNano: unixNano(span.endTime),
                attributes: Object.entries(span.attributes).map(
                  ([key, value]) => {
                    if (typeof value === "boolean")
                      return { key, value: { boolValue: value } };
                    if (typeof value === "number") {
                      if (Number.isInteger(value))
                        return { key, value: { intValue: String(value) } };
                      return { key, value: { doubleValue: value } };
                    }
                    return { key, value: { stringValue: value } };
                  },
                ),
                status,
              };
            }),
          },
        ],
      },
    ],
  };
}

export function createRunExport(
  environment: Partial<
    Pick<
      HubEnvironment,
      | "OTEL_EXPORTER_OTLP_ENDPOINT"
      | "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"
      | "OTEL_SERVICE_NAME"
    >
  > &
    ProductConfigEnvironment,
  exporter?: SpanExporter,
) {
  if (
    exporter === undefined &&
    !environment.OTEL_EXPORTER_OTLP_ENDPOINT &&
    !environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
  )
    return undefined;
  let current: FinishedSpan | undefined;
  const provider = new BasicTracerProvider({
    idGenerator: {
      generateTraceId() {
        if (!current) throw new Error("No agent span to export");
        return hexId(32, current.traceKey);
      },
      generateSpanId() {
        if (!current) throw new Error("No agent span to export");
        return hexId(16, current.traceKey, current.key);
      },
    },
    // The hub's own name and version are merged last, so the deployment's attributes cannot hide them.
    resource: detectResources({ detectors: [envDetector] }).merge(
      resourceFromAttributes({
        [ATTR_SERVICE_VERSION]: version,
        [ATTR_SERVICE_NAME]:
          environment.OTEL_SERVICE_NAME ||
          createProductConfig(environment).naming.productName,
      }),
    ),
    spanProcessors: [
      new BatchSpanProcessor(exporter ?? new OTLPTraceExporter()),
    ],
  });
  const tracer = provider.getTracer("corbits-builder");
  return {
    send(spans: FinishedSpan[]): void {
      for (const record of spans) {
        try {
          let parent = ROOT_CONTEXT;
          if (record.parentKey !== undefined)
            parent = trace.setSpanContext(ROOT_CONTEXT, {
              traceId: hexId(32, record.traceKey),
              spanId: hexId(16, record.traceKey, record.parentKey),
              traceFlags: 1,
            });
          current = record;
          const span = tracer.startSpan(
            record.name,
            {
              startTime: record.startTime,
              attributes: record.attributes,
            },
            parent,
          );
          if (record.error !== undefined)
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: record.error,
            });
          span.end(record.endTime);
        } catch (error) {
          let errorType: string = typeof error;
          if (error instanceof Error) errorType = error.name;
          log.error("Agent trace export failed", {
            errorType,
          });
        } finally {
          current = undefined;
        }
      }
    },
    async shutdown(): Promise<void> {
      await provider.shutdown();
    },
  };
}
