import type { AppFolderIsolation } from "@corbits-builder/schemas/project";

export const productName = "Builder";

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

/** The modes a folder project's coder runs its commands in, named and explained alike wherever they show. */
export const sandboxModes = {
  labels: { sandbox: "Sandboxed", none: "Unrestricted" },
  unrestrictedWarning:
    "Running in this mode will expose the contents of your entire computer to Builder and allow it to run commands as you.",
} as const;

/** The modes in the order every menu lists them. */
export const SANDBOX_MODES: readonly AppFolderIsolation[] = ["sandbox", "none"];
