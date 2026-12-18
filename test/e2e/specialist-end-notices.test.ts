import { expect, test } from "bun:test";
import { type } from "arktype";
import { startTestHub } from "./support/hub.ts";
import {
  classifyRole,
  formatOpenAISseResponse,
  OpenAIChatRequest,
} from "./support/recorded-model.ts";

const LOOK_UP = "Look up which weather services have a free plan.";
const CONSTRAINTS = "Write the constraints for a weather app for a team.";

const text = (content: unknown) =>
  typeof content === "string" ? content : JSON.stringify(content ?? "");

// A coordinator that starts a writer and a worker in one turn. The worker's every model call is
// refused as a bad login, so it fails; the writer files its document and finishes.
function modelWithTwoSpecialists() {
  const told: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname.endsWith("/models"))
        return Response.json({
          object: "list",
          data: [{ id: "recorded-replay", object: "model" }],
        });
      const body = OpenAIChatRequest(await request.json());
      if (body instanceof type.errors) throw new Error(body.summary);
      const tools = new Set(
        (body.tools ?? []).flatMap((tool) =>
          tool.function?.name ? [tool.function.name] : [],
        ),
      );
      const reply = (turn: Parameters<typeof formatOpenAISseResponse>[0]) =>
        new Response(formatOpenAISseResponse(turn), {
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        });
      const last = body.messages.at(-1);
      const answered = body.messages.some(
        (message) => message.role === "assistant",
      );
      if (classifyRole(body, tools) !== "coordinator") {
        const assignment = text(
          body.messages.find((message) => message.role === "user")?.content,
        );
        if (assignment.includes(LOOK_UP))
          return Response.json(
            {
              error: {
                message: "Incorrect API key provided.",
                type: "invalid_request_error",
                code: "invalid_api_key",
              },
            },
            { status: 401 },
          );
        if (!answered)
          return reply({
            toolCalls: [
              {
                id: "w_file",
                name: "write_artifact",
                arguments: {
                  kind: "constraints",
                  title: "Constraints: Weather app",
                  content:
                    "## In short\n- The team opens it without an account.\n\n## Constraints\n- Works without an account.",
                },
              },
            ],
          });
        return reply({ text: "Filed the constraints." });
      }
      if (last?.role === "user" && answered) told.push(text(last.content));
      if (last?.role === "tool") return reply({ text: "Both are on it." });
      if (!answered)
        return reply({
          toolCalls: [
            {
              id: "c_write",
              name: "execute",
              arguments: {
                plugin: "writer",
                action: "write",
                input: {
                  kind: "constraints",
                  title: "Constraints: Weather app",
                  instruction: CONSTRAINTS,
                },
              },
            },
            {
              id: "c_look",
              name: "execute",
              arguments: {
                plugin: "worker",
                action: "do",
                input: { instruction: LOOK_UP },
              },
            },
          ],
        });
      return reply({ text: "Noted." });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    // The messages the coordinator was sent after its first reply: the hub's notes.
    told: () => told,
    stop: () => server.stop(true),
  };
}

test("a specialist that fails does not hold back the note of one that finishes beside it", async () => {
  const model = modelWithTwoSpecialists();
  const hub = await startTestHub(model);
  try {
    const { client, workspaceTenantId } = hub;
    const projectId = `specialist-end-notices-${crypto.randomUUID()}`;
    await client.mutateProject(workspaceTenantId, projectId, {
      mutationId: `mut-${projectId}`,
      idempotencyKey: `idem-${projectId}`,
      command: "create_project",
      payload: {
        title: "Two specialists",
        profile: "recorded_replay",
        problemStatement: "Build a weather app for our team.",
      },
    });
    const notes = () => {
      const all = model.told().join("\n\n");
      return {
        // A refused login leads its note with the reconnect line; the run is named after it.
        worker: all.includes("The worker do action in run"),
        writer: all.includes("The writer's write finished"),
      };
    };
    for (let i = 0; i < 200; i++) {
      const { worker, writer } = notes();
      if (worker && writer) break;
      await Bun.sleep(500);
    }
    expect(notes()).toEqual({ worker: true, writer: true });
  } finally {
    await hub.close();
    await model.stop();
  }
}, 150_000);
