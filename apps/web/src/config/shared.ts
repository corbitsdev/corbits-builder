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

// A file's size at a glance: bytes, KB or MB, a decimal only where it says something.
export const fileSize = (bytes: number) => {
  if (bytes < 1024) return `${String(bytes)} B`;
  const [value, unit] =
    bytes < 1_048_576 ? [bytes / 1024, "KB"] : [bytes / 1_048_576, "MB"];
  return `${value < 10 ? value.toFixed(1) : String(Math.round(value))} ${unit}`;
};

// The words for a count: the first for one thing, else the second.
export const forCount = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

// The words for what a call names, else the words for a call that names nothing.
export const withSubject = (
  subject: string | undefined,
  alone: string,
  named: (subject: string) => string,
) => (subject === undefined ? alone : named(subject));
