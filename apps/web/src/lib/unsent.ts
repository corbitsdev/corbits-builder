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

/** What is kept under a key now, for a handler that needs it once. */
export function readUnsent(key: string): string {
  return store.read(key) ?? "";
}

/** Whether anything but space is kept under a key; renders again only when that changes. */
export function useHasUnsent(key: string): boolean {
  const read = () => readUnsent(key).trim() !== "";
  return useSyncExternalStore(store.subscribe, read, read);
}

/** Writes what is kept under a key, without following it. */
export function writeUnsent(key: string, next: SetStateAction<string>): void {
  const value = typeof next === "function" ? next(readUnsent(key)) : next;
  store.write(key, value === "" ? null : value);
}

export function useUnsent(
  key: string,
): [string, (value: SetStateAction<string>) => void] {
  const read = () => readUnsent(key);
  const value = useSyncExternalStore(store.subscribe, read, read);
  const set = (next: SetStateAction<string>) => writeUnsent(key, next);
  return [value, set];
}
