import { expect, test } from "bun:test";
import { join } from "node:path";
import { type } from "arktype";
import { CheckList } from "@corbits-builder/schemas/artifact";
import {
  call,
  calls,
  CHECK_STACK_MS,
  execute,
  ok,
  openProject,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
  type Turn,
} from "../support/scripted-project.ts";
import { toolReplay } from "../support/tool-replay.ts";

const INSTRUCTION =
  "Build the echo command-line tool from the build plan: it prints back the words it is given.";
const REPORT =
  "Your echo tool is built: it prints back whatever you give it, its tests pass and check-stack passed.";
// The bare starter's CHECKS.txt, which the coder reports as the project's checks.
const CHECKS = [
  "bun install --frozen-lockfile",
  "bun run typecheck",
  "bun run test",
  "bun run build",
];
const PROGRAM = `// Prints its arguments back, joined by spaces, the way the shell's echo does.
export function echo(args: readonly string[]): string {
  return args.join(" ");
}

if (import.meta.main) console.log(echo(Bun.argv.slice(2)));
`;
const passingTest = `import { expect, test } from "bun:test";
import { echo } from "./index.ts";

test("prints back every argument, joined by spaces", () => {
  expect(echo(["hello", "there"])).toBe("hello there");
});
`;
const CHANGE =
  "Make the echo tool shout: it prints the words back in capital letters.";
const CHANGED = "Your echo tool shouts now, and check-stack passed.";
const TOOL_REPLAY = toolReplay(
  join(import.meta.dir, "../../fixtures/tools/non-web-build"),
);
const StartedRuns = type({ runs: type({ runId: "string" }).array() });
const SavedTexts = type({
  "+": "ignore",
  turns: type({
    "+": "ignore",
    role: "string",
    content: type({ "+": "ignore", type: "string", "text?": "string" }).array(),
  }).array(),
});

const write = (id: string, path: string, content: string) =>
  call(id, "write_file", { path, content });
const checkStack = (id: string) =>
  call(id, "run_shell", { command: "check-stack", timeout: CHECK_STACK_MS });

// The coordinator has a coder build the tool once the person says the plan is filed.
const BUILD_COORDINATOR: readonly Turn[] = [
  turn(user("command-line tool"), say("Tell me when the plan is filed.")),
  turn(
    user("build it"),
    execute("c_build", "coder", "build", {
      starter: "bare",
      instruction: INSTRUCTION,
    }),
  ),
  turn(results(ok("c_build", "execute")), say("A coder is building it.")),
  turn(user(REPORT), say("Your echo tool is built.")),
];
const BUILD_CODER: readonly Turn[] = [
  turn(
    user(INSTRUCTION),
    calls(
      write("coder_program", "src/index.ts", PROGRAM),
      write("coder_test", "src/index.test.ts", passingTest),
    ),
  ),
  turn(
    results(ok("coder_program", "write_file"), ok("coder_test", "write_file")),
    call("coder_values", "report_values", {
      values: [{ name: "stack.checks", value: CHECKS.join("\n") }],
    }),
  ),
  turn(results(ok("coder_values", "report_values")), checkStack("coder_check")),
  turn(
    results(ok("coder_check", "run_shell", "The app is filed as version")),
    say(REPORT),
  ),
];

// The person files the build plan and asks for the build, and the coder's build finishes.
async function built(project: ScriptedProject) {
  await project.heard("Tell me when the plan is filed.");
  const plan = await project.call("POST", `${project.path}/artifacts`, {
    kind: "build_plan",
    title: "Build plan",
    content:
      "## In short\nA TypeScript command-line tool on Bun that prints back the words it is given, with tests.",
  });
  expect(plan.status).toBe(200);
  await project.say("The plan is filed, build it.");
  await project.filed("app", 1);
  await project.heard("Your echo tool is built.");
}

test("a command-line tool built from the bare starter finishes on the checks its coder reports, and the hub's builds check runs those same commands", async () => {
  const project = await openProject({
    start: {
      idea: "I want a command-line tool that echoes things back to me.",
      title: "Echo",
    },
    toolReplay: TOOL_REPLAY,
    runs: {
      coordinator: { role: "coordinator", turns: BUILD_COORDINATOR },
      coder: { role: "coder", turns: BUILD_CODER },
    },
  });
  try {
    await built(project);
    const finished = project.resultOf("coder_check").text;
    for (const command of CHECKS) expect(finished).toContain(`✓ ${command}`);

    expect(await project.values(["stack.starter", "stack.checks"])).toEqual({
      "stack.starter": "bare",
      "stack.checks": CHECKS.join("\n"),
    });
    const builds = CheckList.assert(
      (await project.call("GET", `${project.path}/checks`)).body,
    ).checks.find(
      ({ plugin, action }) => plugin === "coder" && action === "builds",
    );
    expect(builds).toMatchObject({ result: "pass", current: true });
    expect(builds?.summary).toContain(CHECKS.join(", then "));
    // Nothing to preview: the project serves no web app.
    expect((await project.call("GET", `${project.path}/app`)).status).toBe(409);
    await project.finish();
  } finally {
    await project.close();
  }
}, 900_000);

test("a change after the build is a run of its own that starts from the build's conversation, shortened", async () => {
  const project = await openProject({
    start: {
      idea: "I want a command-line tool that echoes things back to me.",
      title: "Echo",
    },
    toolReplay: TOOL_REPLAY,
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          ...BUILD_COORDINATOR,
          turn(
            user("shout"),
            execute("c_change", "coder", "change", { instruction: CHANGE }),
          ),
          turn(
            results(ok("c_change", "execute")),
            say("A coder is changing it."),
          ),
          turn(user(CHANGED), say("Your echo tool shouts.")),
        ],
      },
      coder: { role: "coder", turns: BUILD_CODER },
      change: {
        role: "coder",
        turns: [
          turn(
            user(CHANGE),
            calls(
              write(
                "change_program",
                "src/index.ts",
                PROGRAM.replace(
                  'args.join(" ")',
                  'args.join(" ").toUpperCase()',
                ),
              ),
              // The real check-stack runs the tests, which must expect the shout.
              write(
                "change_test",
                "src/index.test.ts",
                passingTest.replace('"hello there"', '"HELLO THERE"'),
              ),
            ),
          ),
          turn(
            results(
              ok("change_program", "write_file"),
              ok("change_test", "write_file"),
            ),
            checkStack("change_check"),
          ),
          turn(results(ok("change_check", "run_shell")), say(CHANGED)),
        ],
      },
    },
  });
  try {
    await built(project);
    await project.say("Make it shout.");
    await project.heard("Your echo tool shouts.");

    expect(await project.actionsRun()).toEqual(["coder build", "coder change"]);
    const [change] = StartedRuns.assert(
      JSON.parse(project.resultOf("c_change").text),
    ).runs;
    if (!change) throw new Error("no_change_run");
    const state = await project.call(
      "GET",
      `/api/tenants/${project.tenantId}/workflows/runs/${change.runId}/steps/work/state`,
    );
    expect(state.status).toBe(200);
    const { turns } = SavedTexts.assert(state.body);
    const said = (role: string) =>
      turns
        .filter((turn) => turn.role === role)
        .flatMap((turn) => turn.content.map(({ text }) => text))
        .filter((text) => text !== undefined);
    const assigned = said("user");
    const build = assigned.findIndex((text) => text.includes(INSTRUCTION));
    expect(build).toBeGreaterThanOrEqual(0);
    expect(assigned.findIndex((text) => text.includes(CHANGE))).toBeGreaterThan(
      build,
    );
    expect(said("assistant")).toEqual([REPORT, CHANGED]);
    await project.finish();
  } finally {
    await project.close();
  }
}, 900_000);
