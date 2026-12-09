import { expect, test } from "bun:test";
import {
  call,
  execute,
  ok,
  openProject,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";

const VALUE = "design.sample-html";
const DRAFT = "Draft the sample page now.";
const REPORT = "Drafted the walk list.";
const INSTRUCTION =
  "Draft the sample page of a dog-walking app where walkers see today's walks.";
const PAGE = `<!doctype html>
<html lang="en">
<head><style>body { background: var(--background); color: var(--foreground); font-family: var(--font-sans); }</style></head>
<body><main><h1>Today's walks</h1><p>Biscuit, 9:00, Elm Park</p></main></body>
</html>
`;
const kinds = async (project: ScriptedProject) =>
  (await project.artifacts()).map(({ kind }) => kind).sort();

test("a sampler run saves the sample page as a value, files nothing and refuses an empty page", async () => {
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("dog-walking"), say("Tell me when to draft.")),
          turn(
            user(DRAFT),
            execute("c_draft", "designer", "draft-sample", {
              instruction: INSTRUCTION,
            }),
          ),
          turn(results(ok("c_draft", "execute")), say("Drafting now.")),
          turn(user(REPORT), say("The sample is ready.")),
        ],
      },
      sampler: {
        role: "sampler",
        turns: [
          turn(
            user(),
            call("s_save", "report_values", {
              values: [{ name: VALUE, value: PAGE }],
            }),
          ),
          turn(results(ok("s_save", "report_values")), say(REPORT)),
        ],
      },
    },
  });
  try {
    const { path } = project;
    await project.heard("Tell me when to draft.");
    const filedBefore = await kinds(project);

    await project.say(DRAFT);
    await project.heard("The sample is ready.");

    expect(await project.values([VALUE])).toEqual({ [VALUE]: PAGE });
    expect(await kinds(project)).toEqual(filedBefore);

    const empty = await project.call("POST", `${path}/values`, {
      values: { [VALUE]: "" },
    });
    expect(empty.status).toBe(400);
    expect(empty.body).toMatchObject({
      code: "invalid_project_value",
      key: VALUE,
    });
    expect(await project.values([VALUE])).toEqual({ [VALUE]: PAGE });

    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
