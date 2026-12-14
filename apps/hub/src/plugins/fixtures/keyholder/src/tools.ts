import { type } from "arktype";
import { defineTool, type AgentTools } from "@corbits-builder/plugin/tools";

// Calls the Keyholder API through the fetch the hub mediates, which adds the saved key; the tool
// never sees the key and returns only what the API answered.
const tools: AgentTools = [
  defineTool({
    name: "check_keyholder",
    description: "Check the Keyholder API and return what it answered.",
    input: type({ "+": "reject" }),
    credentials: ["keyholder-api"],
    run: async (_input, context) => {
      const api = await context.credentials.http("keyholder-api");
      if (api === undefined) throw new Error("credential_unbound");
      const response = await api.fetch("/check");
      return JSON.stringify({
        status: response.status,
        body: await response.text(),
      });
    },
  }),
];

export default tools;
