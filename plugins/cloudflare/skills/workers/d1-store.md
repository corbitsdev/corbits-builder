# Data in D1

Moves the starter's `createStore` collections into D1, Cloudflare's SQLite, without changing a route.

## Outcome

Every route keeps calling a collection's `read` and `update`. On Workers each collection is one row in D1; under Bun it stays a JSON file in `server/data`, so Live Preview and its data are unchanged.

## What good looks like

- `server/src/store.ts` keeps `createStore(name, schema, initial)` and validates every read and write, but stores through a `Storage` the entry chooses with `useStorage`:

  ```ts
  export type Storage = {
    read(name: string): Promise<unknown>; // undefined when never written
    update(
      name: string,
      change: (current: unknown) => Promise<unknown>,
    ): Promise<void>;
  };
  ```

- `server/src/storage/files.ts` exports `fileStorage`: the starter's current file code moved behind `Storage` (atomic write through a `.tmp` file and rename, one update at a time). Only `index.ts` imports it.
- `server/src/storage/d1.ts` exports `d1Storage(db)` and a `D1Database` type covering only what it uses, so the app needs no Cloudflare package: `db.prepare(sql).bind(...values)`, then `.first()` (the row or `null`) or `.run()` (`meta.changes`, the rows changed).
- Many copies of the worker run at once, so `d1Storage.update` writes only if the row's version is still the one it read (`UPDATE … SET value = ?, version = version + 1 WHERE name = ? AND version = ?`, or `INSERT … ON CONFLICT (name) DO NOTHING` for a new row). When `meta.changes` is 0 it reads and tries again after a short random wait, and throws after a few tries.
- A change function may run more than once, so it only computes the next value; side effects such as email go after `update` returns.
- Values reach SQL only through `?` and `.bind()`, so what people send stays data.

## Migrations

`server/migrations/0001_collections.sql`:

```sql
CREATE TABLE collections (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  version INTEGER NOT NULL
);
```

The publish applies new files in name order, once each, before the new worker answers. A published migration is fixed; the next change is the next file, such as `0002_orders.sql` (letters, digits, `-`, `_`, `.`). A collection's JSON shape lives in its schema and needs no migration; keep the schema able to read rows already stored, with new fields optional or defaulted.

## When a collection outgrows a row

A collection is read and written whole, and a D1 row holds at most 2 MB. That suits settings and lists of a few thousand small records. One that grows without limit, such as messages or orders, or that many people change at once, gets its own table in a migration and a small module of queries beside `d1.ts`, keeping the functions its routes already call.
