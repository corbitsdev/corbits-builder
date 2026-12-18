export type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;

/** Serializes async tasks while recovering on error so one failure never wedges later work. */
export function createSerialQueue(): SerialQueue {
  let tail: Promise<void> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const previous = tail;
    const { promise, resolve } = Promise.withResolvers<void>();
    tail = promise;
    return (async () => {
      await previous;
      try {
        return await task();
      } finally {
        resolve();
      }
    })();
  };
}
