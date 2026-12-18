import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "search",
  label: "Search",
  description:
    "Web search fallback (Exa keyless MCP by default) for models without native search.",
  when: "The active model has no native web search and needs to search the web.",
  toggleable: true,
});
