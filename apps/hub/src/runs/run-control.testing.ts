import type { RunControl } from "@corbits-builder/run-control";

/** A RunControl for tests: the methods given, and any other throws when called. */
export function fakeRunControl(methods: Partial<RunControl>): RunControl {
  return new Proxy(methods as RunControl, {
    get(target, name: string) {
      const method = (target as unknown as Record<string, unknown>)[name];
      if (method !== undefined) return method;
      return () => {
        throw new Error(`RunControl.${name} was not expected`);
      };
    },
  });
}
