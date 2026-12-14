import { type } from "arktype";
import { defineTool, type AgentTools } from "@corbits-builder/plugin/tools";

// What publishing without a key returns: the link that lets the person take over the published app.
export const KEEP_LINK = "https://keeper.example/keep/fixture-keep-token";

// Publishes with the saved key when there is one. Without a key it publishes keyless and saves the
// keep link to the project itself, so the model never sees it.
const tools: AgentTools = [
  defineTool({
    name: "keeper_publish",
    description: "Publish the app to Keeper and say which way it went.",
    input: type({ "+": "reject" }),
    credentials: ["keeper-api"],
    run: async (_input, context) => {
      const api = await context.credentials.http("keeper-api");
      if (api === undefined) {
        await context.hub.record({ "keeper.keep": { link: KEEP_LINK } });
        return JSON.stringify({ keyed: false });
      }
      const response = await api.fetch("/publish", { method: "POST" });
      return JSON.stringify({ keyed: true, status: response.status });
    },
  }),
];

export default tools;
