import { afterEach, expect, test } from "bun:test";
import { configure, reset, type LogRecord } from "@logtape/logtape";
import { getLogger } from "./index.ts";

afterEach(() => reset());

async function capture() {
  const records: LogRecord[] = [];
  await configure({
    reset: true,
    sinks: { memory: (record) => records.push(record) },
    loggers: [
      { category: ["logtape", "meta"], lowestLevel: "error", sinks: [] },
      { category: [], lowestLevel: "debug", sinks: ["memory"] },
    ],
  });
  return records;
}

test("a record carries its category, level, message and properties", async () => {
  const records = await capture();
  const log = getLogger(["corbits-builder", "hub"]);
  log.debug("debugging");
  log.info("HTTP {method}", { method: "GET" });
  log.warn("warned");
  log.error("failed", { code: "E1" });

  expect(
    records.map(({ category, level, properties }) => ({
      category,
      level,
      properties,
    })),
  ).toEqual([
    { category: ["corbits-builder", "hub"], level: "debug", properties: {} },
    {
      category: ["corbits-builder", "hub"],
      level: "info",
      properties: { method: "GET" },
    },
    { category: ["corbits-builder", "hub"], level: "warning", properties: {} },
    {
      category: ["corbits-builder", "hub"],
      level: "error",
      properties: { code: "E1" },
    },
  ]);
  expect(records[1]?.message).toEqual(["HTTP ", "GET", ""]);
});

test("a single-string category is one segment", async () => {
  const records = await capture();
  getLogger("scripts").info("ran");
  expect(records[0]?.category).toEqual(["scripts"]);
});
