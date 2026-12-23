import {
  appendFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

// The one-time token on the address the first window opens; anyone holding a log could use it.
const LOCAL_TOKEN = /(local_token=)[^\s&"']+/g;

/** `line` without the one-time token a server's ready line carries. */
export const withoutToken = (line: string): string =>
  line.replace(LOCAL_TOKEN, "$1[redacted]");

export type FileLogOptions = {
  /** Made on first use, so it can name a folder the app only knows once it runs. */
  folder: () => string;
  /** `desktop` makes desktop.log, then desktop.1.log, desktop.2.log, ... */
  name: string;
  maxBytes: number;
  /** Older files kept beside the live one. */
  keep: number;
  now?: () => Date;
};

/**
 * A log line writer for an installed app, which has no console. Each line is stamped, and the file is
 * rolled over at `maxBytes`. It never throws: a log that cannot be written must not stop the app.
 */
export function fileLog(options: FileLogOptions): (line: string) => void {
  const now = options.now ?? (() => new Date());
  let live: string | undefined;
  const rotate = (path: string, folder: string) => {
    const old = (n: number) => join(folder, `${options.name}.${String(n)}.log`);
    rmSync(old(options.keep), { force: true });
    for (let n = options.keep - 1; n >= 1; n--)
      if (statExists(old(n))) renameSync(old(n), old(n + 1));
    renameSync(path, old(1));
  };
  return (line) => {
    try {
      if (live === undefined) {
        const folder = options.folder();
        mkdirSync(folder, { recursive: true });
        live = join(folder, `${options.name}.log`);
      }
      const folder = join(live, "..");
      if (statExists(live) && statSync(live).size >= options.maxBytes)
        rotate(live, folder);
      appendFileSync(live, `${now().toISOString()} ${withoutToken(line)}\n`);
    } catch {
      // Nothing to do: see above.
    }
  };
}

function statExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}
