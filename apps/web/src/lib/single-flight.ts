export function singleFlight<T>(run: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  const settle = async (call: Promise<T>) => {
    try {
      return await call;
    } finally {
      pending = null;
    }
  };
  return () => {
    pending ??= settle(run());
    return pending;
  };
}
