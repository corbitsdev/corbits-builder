import type { ReactorDirector } from "@intx/types/runtime";

export const THRASH_WARN_AT = 3;
export const THRASH_HALT_AT = 5;
const THRASH_COMMAND_PREVIEW = 120;

export type ThrashResult = {
  count: number;
  warning?: string;
  haltReason?: string;
};

export type ThrashDetector = {
  record(command: string, code: number): ThrashResult;
  haltReason(): string | undefined;
  reset(): void;
};

/** Tracks consecutive identical failing shell commands to warn and then halt loops. */
export function createThrashDetector(): ThrashDetector {
  let lastSignature: string | undefined;
  let count = 0;
  let reason: string | undefined;

  return {
    record(command: string, code: number): ThrashResult {
      if (code === 0) {
        lastSignature = undefined;
        count = 0;
        reason = undefined;
        return { count: 0 };
      }
      const normalized = command.trim();
      const signature = `${String(code)}:${normalized}`;
      if (signature === lastSignature) count += 1;
      else {
        lastSignature = signature;
        count = 1;
      }
      if (count >= THRASH_HALT_AT) {
        const preview = normalized.length > THRASH_COMMAND_PREVIEW ? `${normalized.slice(0, THRASH_COMMAND_PREVIEW)}...` : normalized;
        reason = `Paused because the same shell command failed ${String(count)} times in a row with exit code ${String(code)}: ${preview}. Review the error and send a new direction to continue.`;
        return {
          count,
          warning: `[Repeated failure (${String(count)}/${String(THRASH_HALT_AT)}): halting this turn because this exact command failed ${String(count)} times in a row with exit code ${String(code)}.]`,
          haltReason: reason,
        };
      }
      if (count >= THRASH_WARN_AT) {
        return {
          count,
          warning: `[Repeated failure (${String(count)}/${String(THRASH_HALT_AT)}): this exact command failed ${String(count)} times in a row with exit code ${String(code)}. Stop repeating the same command. Diagnose the root cause or try a different approach.]`,
        };
      }
      return { count };
    },
    haltReason: () => reason,
    reset() {
      lastSignature = undefined;
      count = 0;
      reason = undefined;
    },
  };
}

/** Halts cleanly via the director when the same failing shell signature repeats too many times. */
export function withThrashHalt(inner: ReactorDirector, thrash: ThrashDetector): ReactorDirector {
  return {
    async decide(event, state, caps) {
      if (event.type === "message.received") thrash.reset();
      const actions = await inner.decide(event, state, caps);
      const reason = thrash.haltReason();
      if (reason === undefined) return actions;
      const list = Array.isArray(actions) ? actions : [actions];
      if (!list.some((action) => action.type === "infer")) return actions;
      return [caps.checkpoint("thrash-halt"), caps.reply(reason)];
    },
  };
}
