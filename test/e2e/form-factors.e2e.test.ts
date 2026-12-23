import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  exchangeBootToken,
  FAKE_MODEL_ID,
  postJson,
  startBuilderServer,
  stopBuilderServer,
  waitForRunIdle,
  type ServerHandle,
} from "./harness.ts";

type Step = { say: string } | { shell: string };

const MOCKUP = JSON.stringify({
  instruction: "Design a running tracker with the run of today.",
  lookIdeas: "Left to us.",
  concepts: [{ label: "Workbench", direction: "Plain and dense." }],
  audience: "Runners.",
  screens: ["home: the run of today"],
  formFactors: ["phone-app-ios"],
});

// What the model answers, in order, as the coordinator and as the designer it starts. The commands
// are real: each runs in the agent's own sandbox, against the server's own builder command.
const STEPS: Record<"coordinator" | "designer", Step[]> = {
  coordinator: [
    { shell: `builder execute designer mockup --input '${MOCKUP}'` },
    { say: "Your phone app is being designed." },
    {
      shell:
        "builder files save agents/*/out && builder execute designer review",
    },
    { say: "Your design is ready to review." },
  ],
  designer: [
    {
      shell:
        "cat .inputs/form-factor/phone-app-ios/PLATFORM.md && cp -r .inputs/start/. out/ && sed -i 's|<div data-state=\"populated\">|&Today|' out/form-factors/phone-app-ios/index.html && mkdir -p out/.shots && echo PNG > out/.shots/phone-app-ios__home.png",
    },
    { say: "The phone's screens are made." },
  ],
};

const heard = { coordinator: "", designer: "" };
let model: ReturnType<typeof Bun.serve>;
let builder: ServerHandle | undefined;

const delta = (step: Step) =>
  "say" in step
    ? { role: "assistant", content: step.say }
    : {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: `call-${crypto.randomUUID()}`,
            type: "function",
            function: {
              name: "shell",
              arguments: JSON.stringify({ command: step.shell }),
            },
          },
        ],
      };

beforeAll(async () => {
  model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method === "GET")
        return Response.json({ object: "list", data: [{ id: FAKE_MODEL_ID }] });
      const body = await request.text();
      const agent = body.includes("Your design is the folder out/")
        ? "designer"
        : "coordinator";
      heard[agent] = body;
      const step = STEPS[agent].shift() ?? { say: "Done." };
      const chunk = {
        id: `chatcmpl-${crypto.randomUUID()}`,
        object: "chat.completion.chunk",
        created: 0,
        model: FAKE_MODEL_ID,
      };
      const reason = "say" in step ? "stop" : "tool_calls";
      const events = [
        { index: 0, delta: delta(step), finish_reason: null },
        { index: 0, delta: {}, finish_reason: reason },
      ].map(
        (choice) =>
          `data: ${JSON.stringify({ ...chunk, choices: [choice] })}\n\n`,
      );
      return new Response(`${events.join("")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  builder = await startBuilderServer();
});

afterAll(async () => {
  await stopBuilderServer(builder);
  await model.stop(true);
});

test("a person asks for an iPhone app, reviews a phone design and approves it", async () => {
  if (!builder) throw new Error("Builder server did not start.");
  const cookie = await exchangeBootToken(builder);
  const post = async (path: string, body: unknown) => {
    const response = await postJson(`${api}${path}`, cookie, body);
    if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
    return response;
  };
  let api = `${builder.baseUrl}/api`;
  const workspace = await post("/workspaces", { name: "E2E Form factors" });
  const { id: tenantId } = (await workspace.json()) as { id: string };
  api += `/tenants/${tenantId}`;
  await post("/settings/custom-providers", {
    name: "Scripted LLM",
    connection: {
      api: "openai-compatible",
      baseURL: `http://127.0.0.1:${String(model.port)}/v1`,
      keyless: true,
    },
    models: [
      {
        id: FAKE_MODEL_ID,
        label: "Scripted Model",
        contextWindow: 200_000,
        maxOutputTokens: 2048,
      },
    ],
  });
  const projectId = `p-ff-${crypto.randomUUID().slice(0, 8)}`;
  api += `/projects/${projectId}`;
  await post("/mutations", {
    mutationId: crypto.randomUUID(),
    command: "create_project",
    payload: { title: "Running tracker" },
  });
  await post("/messages", { content: "Make me an iPhone app to track runs." });

  const get = async <T>(path: string) =>
    (await (await fetch(`${api}${path}`, { headers: { cookie } })).json()) as T;
  type Asked = { questions: { questionId: string }[] };
  let question: Asked["questions"][number] | undefined;
  const deadline = Date.now() + 30_000;
  while (question === undefined && Date.now() < deadline) {
    await Bun.sleep(100);
    [question] = (await get<Asked>("/conversation")).questions;
  }
  expect(question, heard.coordinator.slice(-2000)).toBeDefined();

  // The designer was told of the phone, and read its iOS rules in its own sandbox.
  expect(heard.designer).toContain("Phone app, iOS (phone-app-ios)");
  expect(heard.designer).toContain("# iOS");

  type Listed = {
    artifacts: {
      artifactId: string;
      kind: string;
      files?: { url: string; shots?: string[]; formFactors?: unknown };
    }[];
  };
  const { artifacts } = await get<Listed>("/artifacts");
  expect(artifacts.map(({ kind }) => kind)).not.toContain("design");
  const option = artifacts.find(({ kind }) => kind === "design_option");
  expect(option?.files?.shots).toEqual([".shots/phone-app-ios__home.png"]);
  expect(option?.files?.formFactors).toEqual([
    {
      key: "phone-app-ios",
      label: "Phone app, iOS",
      sizes: [{ name: "phone", width: 390, height: 844 }],
    },
  ]);
  // The page the review opens is served, and so is the look it links.
  const page = new URL(
    "form-factors/phone-app-ios/index.html",
    option?.files?.url,
  );
  const served = await fetch(page);
  expect(served.status).toBe(200);
  const [, look = ""] =
    /href="([^"]*tokens\.css)"/.exec(await served.text()) ?? [];
  expect((await fetch(new URL(look, page))).status).toBe(200);

  await post("/answers", {
    questionId: question?.questionId,
    answer: {
      output: { decision: "approved", version: 1, option: option?.artifactId },
    },
  });
  await waitForRunIdle(builder.baseUrl, cookie, tenantId, projectId);
  const after = await get<Listed>("/artifacts");
  expect(after.artifacts.map(({ kind }) => kind)).toContain("design");
}, 60_000);
