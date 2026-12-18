// Builder's logger. One small surface over LogTape, so call sites name a category and properties
// and never the logging library. Sinks, levels and request context are the process's to configure
// with LogTape directly.
import { getLogger as getLogTapeLogger } from "@logtape/logtape";
import { installDefaultSink } from "./default-sink.ts";

installDefaultSink();

type LogFn = (message: string, properties?: Record<string, unknown>) => void;
export type Logger = { debug: LogFn; info: LogFn; warn: LogFn; error: LogFn };

export function getLogger(category: string | readonly string[]): Logger {
  const logger = getLogTapeLogger(
    typeof category === "string" ? category : [...category],
  );
  return {
    debug: (message, properties) => logger.debug(message, properties),
    info: (message, properties) => logger.info(message, properties),
    warn: (message, properties) => logger.warn(message, properties),
    error: (message, properties) => logger.error(message, properties),
  };
}
