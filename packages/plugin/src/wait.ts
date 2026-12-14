/** Sleeps ms, unless the run is cancelled first, which throws as a cancelled call does. */
export async function waitFor(
  sleep: (ms: number) => Promise<void>,
  ms: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const cancelled = Promise.withResolvers<never>();
  const cancel = () => cancelled.reject(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await Promise.race([sleep(ms), cancelled.promise]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
