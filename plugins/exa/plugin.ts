import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "exa",
  label: "Exa Search",
  description: "Keyless web search fallback for models without native search.",
  when: "The active model has no native web search and needs to search the web.",
  toggleable: true,
});
