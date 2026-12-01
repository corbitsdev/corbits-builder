import { expect, test } from "bun:test";
import { exportedName } from "./service.ts";

test("exportedName preserves the extension when a file title has trailing whitespace", () => {
  const taken = new Set<string>();
  expect(exportedName("Shot.png", "file", taken, "file")).toBe("Shot.png");
  expect(exportedName("Shot.png ", "file", taken, "file")).toBe("Shot-2.png");
  expect(exportedName("report.pdf\t\n", "file", taken, "file")).toBe(
    "report.pdf",
  );
  const long = exportedName(`${"a".repeat(70)}.pdf `, "file", taken, "file");
  expect(long.endsWith(".pdf")).toBe(true);
});
