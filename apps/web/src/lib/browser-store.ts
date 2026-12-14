export function createBrowserStore(area: () => Storage) {
  const listeners = new Set<() => void>();
  const inMemory = new Map<string, string | null>();

  return {
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },

    read: (key: string): string | null => {
      const held = inMemory.get(key);
      if (held !== undefined) return held;
      try {
        return area().getItem(key);
      } catch {
        inMemory.set(key, null);
        return null;
      }
    },

    /** Stores the value, or forgets the key when the value is null. */
    write: (key: string, value: string | null): void => {
      try {
        if (value === null) area().removeItem(key);
        else area().setItem(key, value);
        inMemory.delete(key);
      } catch {
        inMemory.set(key, value);
      }
      for (const listener of listeners) listener();
    },
  };
}
