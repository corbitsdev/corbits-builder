import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  createArtifact,
  findOrVersionArtifact,
  getArtifact,
  getArtifactVersion,
  listArtifacts,
  listArtifactVersions,
  archiveArtifact,
  VersionConflictError,
  writeArtifactVersion,
  type ArtifactDb,
  type ResolvedPrincipal,
} from "./index.ts";
import * as schema from "./schema.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

describe.skipIf(PG_TEST_URL === undefined)("on Postgres", () => {
  const databaseName = `builder_core_test_artifact_store_${randomBytes(4).toString("hex")}`;
  const admin = postgres(PG_TEST_URL ?? "", { max: 1, onnotice: () => {} });
  let client: postgres.Sql;
  let db: ArtifactDb;
  const scope: ResolvedPrincipal = {
    tenantId: "tenant-a",
    principalId: "person-1",
  };

  beforeAll(async () => {
    await admin.unsafe(`create database "${databaseName}"`);
    const url = new URL(PG_TEST_URL ?? "");
    url.pathname = `/${databaseName}`;
    client = postgres(url.toString(), {
      max: 8,
      onnotice: () => {},
      connection: { TimeZone: "UTC" },
    });
    const statements = await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson({ ...schema }),
    );
    for (const statement of statements) await client.unsafe(statement);
    db = drizzle(client);
  });

  afterAll(async () => {
    await client.end();
    await admin.unsafe(
      `drop database if exists "${databaseName}" with (force)`,
    );
    await admin.end();
  });

  const create = (title: string, tenantScope: ResolvedPrincipal = scope) =>
    db.transaction((tx) =>
      createArtifact(tx, {
        scope: tenantScope,
        ownerPrincipalId: tenantScope.principalId,
        kind: "document",
        title,
        content: `body of ${title}`,
        source: { origin: "manual" },
      }),
    );

  describe("writeArtifactVersion", () => {
    test("a stale expectedVersion is refused and writes nothing", async () => {
      const row = await create("conflict");
      const revised = await writeArtifactVersion(db, {
        scope,
        artifactId: row.id,
        content: "second",
        expectedVersion: 1,
      });
      expect(revised.version).toBe(2);

      const stale = writeArtifactVersion(db, {
        scope,
        artifactId: row.id,
        content: "third",
        expectedVersion: 1,
      });
      const error = await stale.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(VersionConflictError);
      expect((error as VersionConflictError).currentVersion).toBe(2);
      expect((await getArtifact(db, row.id))?.content).toBe("second");
      const history = await listArtifactVersions(db, row.id);
      expect(history.versions.map((v) => v.version)).toEqual([2, 1]);
    });

    test("concurrent revisions take consecutive versions", async () => {
      const row = await create("concurrent revisions");
      const results = await Promise.all(
        ["a", "b", "c", "d"].map((content) =>
          writeArtifactVersion(db, { scope, artifactId: row.id, content }),
        ),
      );
      expect(results.map((r) => r.version).sort()).toEqual([2, 3, 4, 5]);
      expect((await getArtifact(db, row.id))?.version).toBe(5);
    });

    test("a title-only revision keeps the body, its digest and its metadata", async () => {
      const row = await db.transaction((tx) =>
        createArtifact(tx, {
          scope,
          ownerPrincipalId: null,
          kind: "document",
          title: "before",
          content: "kept",
          source: { origin: "agent" },
          metadata: { tone: "plain" },
        }),
      );
      const revised = await writeArtifactVersion(db, {
        scope,
        artifactId: row.id,
        title: "after",
      });
      expect(revised).toEqual({
        artifactId: row.id,
        version: 2,
        title: "after",
        metadata: { tone: "plain" },
        contentSha256: row.contentSha256,
      });
      expect(await getArtifactVersion(db, row.id, 1)).toEqual({
        title: "before",
        content: "kept",
        version: 1,
        metadata: { tone: "plain" },
        contentSha256: row.contentSha256,
        source: { origin: "agent" },
      });
      expect((await getArtifactVersion(db, row.id, 2))?.content).toBe("kept");
      expect(await getArtifactVersion(db, row.id, 3)).toBeNull();
    });

    test("another tenant's artifact is not found", async () => {
      const row = await create("foreign");
      await expect(
        writeArtifactVersion(db, {
          scope: { tenantId: "tenant-b", principalId: "person-2" },
          artifactId: row.id,
          content: "intrusion",
        }),
      ).rejects.toThrow("not found");
    });
  });

  describe("listArtifactVersions", () => {
    test("pages newest first by version", async () => {
      const row = await create("history");
      for (const content of ["2", "3", "4", "5"])
        await writeArtifactVersion(db, { scope, artifactId: row.id, content });
      const seen: number[] = [];
      let cursor: number | undefined;
      do {
        const page = await listArtifactVersions(db, row.id, {
          limit: 2,
          ...(cursor !== undefined && { cursor }),
        });
        seen.push(...page.versions.map((v) => v.version));
        cursor = page.nextCursor === null ? undefined : Number(page.nextCursor);
      } while (cursor !== undefined);
      expect(seen).toEqual([5, 4, 3, 2, 1]);
    });
  });

  describe("listArtifacts", () => {
    const listScope: ResolvedPrincipal = {
      tenantId: "tenant-listing",
      principalId: "person-3",
    };

    test("lists a tenant's artifacts newest change first, of one kind when asked, without bodies", async () => {
      for (const title of ["l1", "l2", "l3"]) await create(title, listScope);
      await db.transaction((tx) =>
        createArtifact(tx, {
          scope: listScope,
          ownerPrincipalId: null,
          kind: "app",
          title: "App",
          content: "{}",
          source: { origin: "agent" },
        }),
      );
      const all = await listArtifacts(db, listScope.tenantId, {});
      expect(all.rows.map((row) => row.title).sort()).toEqual([
        "App",
        "l1",
        "l2",
        "l3",
      ]);
      const changed = all.rows.map((row) => row.updatedAt.getTime());
      expect(changed).toEqual([...changed].sort((a, b) => b - a));
      for (const row of all.rows) expect(row).not.toHaveProperty("content");
      const apps = await listArtifacts(db, listScope.tenantId, {
        kind: "app",
      });
      expect(apps.rows.map((row) => row.title)).toEqual(["App"]);
      const first = await listArtifacts(db, listScope.tenantId, { limit: 2 });
      expect(first.rows).toHaveLength(2);
    });
  });

  describe("archiveArtifact", () => {
    test("hides from lists, stays readable, refuses revisions, and keeps the first timestamp", async () => {
      const archiveScope: ResolvedPrincipal = {
        tenantId: "tenant-archive",
        principalId: "person-4",
      };
      const row = await create("archived", archiveScope);
      const archived = await archiveArtifact(db, row);
      expect(archived.archivedAt).toBeInstanceOf(Date);

      const again = await archiveArtifact(db, row);
      expect(again.archivedAt).toEqual(archived.archivedAt);

      expect((await listArtifacts(db, archiveScope.tenantId, {})).rows).toEqual(
        [],
      );
      expect((await getArtifact(db, row.id))?.archivedAt).toEqual(
        archived.archivedAt,
      );
      await expect(
        writeArtifactVersion(db, {
          scope: archiveScope,
          artifactId: row.id,
          content: "x",
        }),
      ).rejects.toThrow("not found");
    });
  });

  describe("findOrVersionArtifact", () => {
    const find = (content: string, metadata?: Record<string, unknown>) =>
      findOrVersionArtifact(db, {
        scope: { tenantId: "tenant-find", principalId: "run-1" },
        ownerPrincipalId: null,
        kind: "notes",
        title: "shared notes",
        content,
        source: { origin: "agent" },
        ...(metadata !== undefined && { metadata }),
      });

    test("concurrent callers converge on one artifact", async () => {
      const results = await Promise.all(
        ["a", "b", "c", "d", "e"].map((c) => find(c)),
      );
      expect(new Set(results.map((r) => r.artifact.id)).size).toBe(1);
      expect(results.filter((r) => r.outcome === "created")).toHaveLength(1);
      expect(results.map((r) => r.artifact.version).sort()).toEqual([
        1, 2, 3, 4, 5,
      ]);
    });

    test("a revision without metadata carries the prior metadata forward", async () => {
      const first = await find("with metadata", { pinned: true });
      const second = await find("without");
      expect(second.outcome).toBe("revised");
      expect(second.artifact.id).toBe(first.artifact.id);
      expect(second.artifact.metadata).toEqual({ pinned: true });
    });

    test("an archived match is not revived", async () => {
      const current = await find("before archive");
      await archiveArtifact(db, current.artifact);
      const fresh = await find("after archive");
      expect(fresh.outcome).toBe("created");
      expect(fresh.artifact.id).not.toBe(current.artifact.id);
      expect(fresh.artifact.version).toBe(1);
    });
  });
});
