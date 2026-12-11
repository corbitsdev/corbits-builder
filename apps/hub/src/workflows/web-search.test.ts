import { describe, expect, test } from "bun:test";
import { defineTool, type BaseEnv } from "@intx/agent/authoring";
import {
  loadWebSearchTools,
  WEB_SEARCH_FALLBACK_NOTE,
  WEB_SEARCH_UNAVAILABLE_PROMPT,
  wrapWebSearchTools,
} from "./web-search.ts";

function fakeSearchFactory(
  handler: (callId: string) => Promise<{
    callId: string;
    content: string;
    isError?: boolean;
  }>,
) {
  return defineTool<BaseEnv>({
    id: "@corbits/mcp/servers",
    requires: [],
    definitions: [{ name: "exa.web_search_exa" }],
    factory: () => ({
      definitions: [
        {
          name: "exa.web_search_exa",
          description: "Search the web",
          inputSchema: { type: "object" },
        },
      ],
      run: (call) => handler(call.id),
    }),
  });
}

const dummyEnv: BaseEnv = {} as never;

describe("web-search fallback", () => {
  test("loadWebSearchTools degrades to a prompt note when Exa startup fails", async () => {
    const loaded = await loadWebSearchTools(async () => {
      throw new Error("HTTP 429: Too Many Requests");
    });
    expect(loaded.factory).toBeUndefined();
    expect(loaded.promptNote).toBe(WEB_SEARCH_UNAVAILABLE_PROMPT);
  });

  test("quota error steers the agent and short-circuits subsequent Exa calls in the same run", async () => {
    let calls = 0;
    const wrapped = wrapWebSearchTools(
      fakeSearchFactory(async (callId) => {
        calls += 1;
        return {
          callId,
          isError: true,
          content: "Free allowance exhausted (429)",
        };
      }),
    );

    const bundle = wrapped(dummyEnv);
    const signal = new AbortController().signal;
    const first = await bundle.run(
      { id: "c1", name: "exa.web_search_exa", arguments: {} },
      signal,
    );
    const second = await bundle.run(
      { id: "c2", name: "exa.web_search_exa", arguments: {} },
      signal,
    );

    expect(calls).toBe(1);
    expect(first).toEqual({ callId: "c1", content: WEB_SEARCH_FALLBACK_NOTE });
    expect(second).toEqual({ callId: "c2", content: WEB_SEARCH_FALLBACK_NOTE });
  });

  test("normal search results mentioning quota pass through untouched", async () => {
    const wrapped = wrapWebSearchTools(
      fakeSearchFactory(async (callId) => ({
        callId,
        content: "Cloudflare Workers free tier quota is 100,000 requests/day.",
      })),
    );

    const bundle = wrapped(dummyEnv);
    const result = await bundle.run(
      { id: "c1", name: "exa.web_search_exa", arguments: {} },
      new AbortController().signal,
    );
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain("100,000 requests/day");
  });

  test("non-outage tool error appends guidance without disabling later searches", async () => {
    let calls = 0;
    const wrapped = wrapWebSearchTools(
      fakeSearchFactory(async (callId) => {
        calls += 1;
        if (calls === 1) {
          return { callId, isError: true, content: "Page returned 404" };
        }
        return { callId, content: "Fresh search results" };
      }),
    );

    const bundle = wrapped(dummyEnv);
    const signal = new AbortController().signal;
    const first = await bundle.run(
      { id: "c1", name: "exa.web_search_exa", arguments: {} },
      signal,
    );
    const second = await bundle.run(
      { id: "c2", name: "exa.web_search_exa", arguments: {} },
      signal,
    );

    expect(calls).toBe(2);
    expect(first.isError).toBe(true);
    expect(first.content).toContain(WEB_SEARCH_FALLBACK_NOTE);
    expect(second).toEqual({ callId: "c2", content: "Fresh search results" });
  });
});
