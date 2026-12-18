// A Streamable HTTP MCP server for the worker-host tests: one tool, `echo`, answering its `text`
// back, on a loopback port of its own.
const tools = [
  {
    name: "echo",
    description: "Answers its text back.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
];

type Message = {
  readonly id?: unknown;
  readonly method?: string;
  readonly params?: { readonly arguments?: { readonly text?: string } };
};

function resultOf(message: Message): unknown {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "echo", version: "0.0.0" },
      };
    case "tools/list":
      return { tools };
    case "tools/call":
      return {
        content: [
          {
            type: "text",
            text: `echo: ${message.params?.arguments?.text ?? ""}`,
          },
        ],
      };
    default:
      return {};
  }
}

export function echoMcpServer(): { readonly url: string } & Disposable {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 204 });
      const message = (await request.json()) as Message;
      // A notification is accepted with no answer.
      if (message.id === undefined) return new Response(null, { status: 202 });
      return Response.json(
        { jsonrpc: "2.0", id: message.id, result: resultOf(message) },
        { headers: { "mcp-session-id": "echo-session" } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${String(server.port)}/mcp`,
    [Symbol.dispose]: () => void server.stop(true),
  };
}
