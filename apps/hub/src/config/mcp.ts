// The browser reaches only loopback, where the coder's own dev app runs on a port the sandbox picks;
// Playwright aborts every other request, which is what lets its page tools run without asking.
// Playwright's MCP server runs inside the coder's own sandbox, so run_code_unsafe's code and the
// files file_upload and drop read by path are confined as the coder's run_shell is.
export const BROWSER_ALLOWED_ORIGINS = ["http://127.0.0.1:*"];

// Exa's keyless remote MCP server, offered to a role that declares the `web` tool. The query names
// its two read-only tools, so the server lists nothing a person would need to approve.
export const WEB_SEARCH_SERVER = {
  name: "exa",
  url: "https://mcp.exa.ai/mcp?tools=web_search_exa,web_fetch_exa",
} as const;

// The role tool that gives an agent web search.
export const WEB_SEARCH_TOOL = "web";
