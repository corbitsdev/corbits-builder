import { type } from "arktype";
import {
  and,
  desc,
  eq,
  lt,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";

// Keyset pages, newest first, with an opaque cursor naming the last row's time and id: the paging
// the web's listings of roles and memberships read.

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const Cursor = type({
  t: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  id: "string",
});
type Cursor = typeof Cursor.infer;

export type PageQuery = { limit: number; cursor: Cursor | null };

export function pageQuery(query: {
  cursor: string | undefined;
  limit: string | undefined;
}): PageQuery {
  const raw = query.limit ? Number(query.limit) : DEFAULT_LIMIT;
  const limit = Number.isNaN(raw)
    ? DEFAULT_LIMIT
    : Math.min(Math.max(1, Math.trunc(raw)), MAX_LIMIT);
  return { limit, cursor: query.cursor ? decode(query.cursor) : null };
}

function decode(cursor: string): Cursor | null {
  try {
    const parsed = Cursor(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return parsed instanceof type.errors ? null : parsed;
  } catch {
    return null;
  }
}

const encode = (createdAt: Date, id: string) =>
  Buffer.from(JSON.stringify({ t: createdAt.toISOString(), id })).toString(
    "base64url",
  );

// The cursor carries milliseconds and the columns microseconds, so pages order and compare on
// the time the cursor can name; rows within one millisecond are told apart by id.
const toMillisecond = (createdAt: SQLWrapper) =>
  sql`date_trunc('milliseconds', ${createdAt})`;

export function after(
  createdAt: SQLWrapper,
  id: SQLWrapper,
  cursor: Cursor | null,
): SQL | undefined {
  if (cursor === null) return undefined;
  const at = toMillisecond(createdAt);
  const t = sql`${cursor.t}::timestamptz`;
  return or(lt(at, t), and(eq(at, t), lt(id, cursor.id)));
}

export const newestFirst = (createdAt: SQLWrapper, id: SQLWrapper) => [
  desc(toMillisecond(createdAt)),
  desc(id),
];

export function page<T>(
  data: T[],
  last: { createdAt: Date; id: string } | undefined,
  limit: number,
): { data: T[]; nextCursor: string | null } {
  return {
    data,
    nextCursor:
      data.length === limit && last ? encode(last.createdAt, last.id) : null,
  };
}
