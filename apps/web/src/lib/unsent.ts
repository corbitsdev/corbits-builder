import { useSyncExternalStore, type SetStateAction } from "react";
import { createBrowserStore } from "./browser-store.ts";

const store = createBrowserStore(() => sessionStorage);

/** Where a project's prompt box keeps what is typed and not yet sent. */
export const composerKey = (projectId: string) =>
  `unsent:composer:${projectId}`;

/** Moves what is kept under one key to another, once the place it belongs exists. */
export function moveUnsent(from: string, to: string): void {
  const value = store.read(from);
  if (value === null) return;
  store.write(to, value);
  store.write(from, null);
}

/** Adds text to what is kept under a key, after what is already typed there. */
export function addUnsent(key: string, text: string): void {
  if (text === "") return;
  const kept = store.read(key);
  store.write(key, kept === null ? text : `${kept}\n\n${text}`);
}

/** What is kept under a key now, without following it. */
export const readUnsent = (key: string): string => store.read(key) ?? "";

/** Follows what is kept under a key, or only what `select` takes from it. */
export function useUnsent(
  key: string,
): [string, (value: SetStateAction<string>) => void];
export function useUnsent<T extends string | boolean>(
  key: string,
  select: (text: string) => T,
): [T, (value: SetStateAction<string>) => void];
export function useUnsent(
  key: string,
  select: (text: string) => string | boolean = (text) => text,
): [string | boolean, (value: SetStateAction<string>) => void] {
  const read = () => select(readUnsent(key));
  const value = useSyncExternalStore(store.subscribe, read, read);
  const set = (next: SetStateAction<string>) => {
    const value = typeof next === "function" ? next(readUnsent(key)) : next;
    store.write(key, value === "" ? null : value);
  };
  return [value, set];
}
