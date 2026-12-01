import { expect, test } from "bun:test";
import { listedVersion } from "./service.ts";

type FakeVersion = { version: number; authorId: string; createdAt: string };

function fakePageReader(allNewestFirst: readonly FakeVersion[], pageSize = 2) {
  const calls: Array<{ cursor?: number; limit: number }> = [];
  const readPage = async (options: { cursor?: number; limit: number }) => {
    calls.push(options);
    const filtered =
      options.cursor === undefined
        ? allNewestFirst
        : allNewestFirst.filter((row) => row.version < options.cursor!);
    const take = Math.min(options.limit, pageSize);
    const versions = filtered.slice(0, take);
    const nextCursor =
      filtered.length > take ? String(versions.at(-1)!.version) : null;
    return { versions, nextCursor };
  };
  return { readPage, calls };
}

test("listedVersion anchors on the listed version when a concurrent write advances the tip", async () => {
  const { readPage } = fakePageReader([
    { version: 6, authorId: "other-run", createdAt: "2026-01-06T00:00:00Z" },
    { version: 5, authorId: "user-1", createdAt: "2026-01-05T00:00:00Z" },
    { version: 4, authorId: "step-run", createdAt: "2026-01-04T00:00:00Z" },
  ]);

  const result = await listedVersion(
    "artifact-1",
    5,
    new Map([
      ["other-run", "later-step"],
      ["step-run", "requirements"],
    ]),
    readPage,
  );

  expect(result).toEqual({
    filedAt: "2026-01-05T00:00:00Z",
    writtenFor: {
      step: "requirements",
      version: 4,
      at: "2026-01-04T00:00:00Z",
    },
  });
});

test("listedVersion follows nextCursor past the first page and stops on the first matching step", async () => {
  const { readPage, calls } = fakePageReader([
    { version: 5, authorId: "user-1", createdAt: "2026-01-05T00:00:00Z" },
    { version: 4, authorId: "user-1", createdAt: "2026-01-04T00:00:00Z" },
    { version: 3, authorId: "step-run", createdAt: "2026-01-03T00:00:00Z" },
    { version: 2, authorId: "user-1", createdAt: "2026-01-02T00:00:00Z" },
    { version: 1, authorId: "older-run", createdAt: "2026-01-01T00:00:00Z" },
  ]);

  const result = await listedVersion(
    "artifact-1",
    5,
    new Map([
      ["step-run", "requirements"],
      ["older-run", "draft"],
    ]),
    readPage,
  );

  expect(result).toEqual({
    filedAt: "2026-01-05T00:00:00Z",
    writtenFor: {
      step: "requirements",
      version: 3,
      at: "2026-01-03T00:00:00Z",
    },
  });
  expect(calls).toHaveLength(2);
});

test("listedVersion skips scanning older versions when no plan step has run", async () => {
  const { readPage, calls } = fakePageReader([
    { version: 5, authorId: "user-1", createdAt: "2026-01-05T00:00:00Z" },
    { version: 4, authorId: "user-1", createdAt: "2026-01-04T00:00:00Z" },
  ]);

  const result = await listedVersion("artifact-1", 5, new Map(), readPage);

  expect(result).toEqual({ filedAt: "2026-01-05T00:00:00Z" });
  expect(calls).toEqual([{ cursor: 6, limit: 1 }]);
});
