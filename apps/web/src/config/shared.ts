export const productName = "Builder";

/**
 * The lead of the opening message the server sends a newly imported project's
 * coordinator on the person's behalf. Matches WORDING.imported in
 * apps/server/src/projects/wording.ts; the thread shows it as a divider.
 */
export const IMPORTED_PROJECT_LEAD =
  "I imported this project from a file. Tell me in a few plain sentences what its documents establish and what comes next.";

export const megabytes = (bytes: number) =>
  `${String(Math.floor(bytes / 1_048_576))} MB`;

// The words for a count: the first for one thing, else the second.
export const forCount = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

// The words for what a call names, else the words for a call that names nothing.
export const withSubject = (
  subject: string | undefined,
  alone: string,
  named: (subject: string) => string,
) => (subject === undefined ? alone : named(subject));
