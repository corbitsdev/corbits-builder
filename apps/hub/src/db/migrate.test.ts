import { expect, test } from "bun:test";
import journal from "./migrations/meta/_journal.json";

// The migrator skips any migration whose `when` is not later than the newest one already applied,
// so an out-of-order entry would never run on an existing database.
test("migration journal timestamps strictly increase", () => {
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);
  const outOfOrder = entries.filter(
    (entry, index) => index > 0 && entry.when <= entries[index - 1]!.when,
  );
  expect(outOfOrder.map((entry) => entry.tag)).toEqual([]);
});
