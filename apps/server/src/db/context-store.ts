import type { ContextCommit, ContextStore, TokenUsage } from "@intx/types/runtime-core";
import { readBlob, readDoc, writeBlob, writeDoc } from "./db.ts";

type Saved = Awaited<ReturnType<ContextStore["load"]>>;
const EMPTY: Saved = {
  turns: [],
  pendingOperations: [],
  tokenUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, thinking: 0 },
  connectorState: null,
};

/** A conversation's tokens so far, as Interchange totals them at each checkpoint; none before its first. */
export async function savedUsage(key: string): Promise<TokenUsage> {
  return (await readDoc<Saved>(`agent:${key}`))?.tokenUsage ?? EMPTY.tokenUsage;
}

/**
 * An agent's conversation as one Postgres row, rewritten at each checkpoint. Interchange's per-cycle
 * prompt, response and manifest files are debugging aids kept in git; here they are not kept.
 */
export function postgresContextStore(key: string): ContextStore {
  const docKey = `agent:${key}`;
  let current: Saved = EMPTY;
  let commits = 0;
  return {
    async load() {
      current = { ...EMPTY, ...(await readDoc<Saved>(docKey)) };
      return current;
    },
    setConnectorState(state) {
      current = { ...current, connectorState: state };
    },
    async writeTurns(turns) {
      current = { ...current, turns };
    },
    async writeMetadata({ pendingOperations, tokenUsage }) {
      current = { ...current, pendingOperations, tokenUsage };
    },
    async commit({ message }): Promise<ContextCommit> {
      await writeDoc(docKey, current);
      commits += 1;
      return { hash: `${key}-${String(commits)}`, message, timestamp: Date.now() };
    },
    async branch() {},
    async log() {
      return [];
    },
    async readAt() {
      return current.turns;
    },
    async writeBlob(name, bytes) {
      await writeBlob(`${docKey}:${name}`, bytes);
    },
    async readBlob(name) {
      const bytes = await readBlob(`${docKey}:${name}`);
      if (!bytes) throw new Error(`no blob ${name}`);
      return bytes;
    },
    async writePrompt() {},
    async writeResponse() {},
    async writeManifest() {},
    async readManifestHistory() {
      return [];
    },
  };
}
