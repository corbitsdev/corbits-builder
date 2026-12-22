import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCall } from "@corbits-builder/isolation/host";
import { actionSteps } from "@corbits-builder/plan";
import { coordinatorTools } from "../coordinator/commands.ts";
import { CATALOG } from "../plugins/catalog.ts";
import type { Forwarder } from "../credentials/forward.ts";
import { openTestSession, sha256 } from "./session-mbt-harness.ts";
import { buildProjectMap } from "./project-map.ts";
import { need } from "./shared.ts";

// Every text a model reads on the way from an idea to a changed app, in a project that saved no form
// factor. It uses only what main had before form factors, so the same file runs in a checkout of
// main, where it wrote fixtures/main-texts.json, and here, where main-parity.test.ts compares.

const QUERIES = [
  "build a web app for a small shop",
  "design a phone app",
  "a new look for my site",
  "make the design work on a watch",
  "menu bar panel for a desktop",
  "change a button on the home screen",
  "publish the app",
];

const MOCKUP = {
  instruction:
    "Design a running tracker that shows today's run and every past run.",
  lookIdeas: "Left to us.",
  concepts: [{ label: "Workbench", direction: "Plain and dense." }],
};
const REVIEWED = ["design-application", "decide-layout", "sign-off"];

export async function mainTexts(
  dataDirectory: string,
  forwarder: Forwarder,
): Promise<Record<string, string>> {
  const { session } = await openTestSession({
    projectId: "proj-main-texts",
    dataDirectory,
    forwarder,
  });
  const cwd = session.coordinatorWorkspace;
  const texts: Record<string, string> = {};

  // Ids, times, folders and the hashes of saved folders differ between two runs of the same code.
  const ids = new Map<string, string>();
  const plain = (text: string) =>
    text
      .replaceAll(dataDirectory, "<data>")
      .replaceAll(
        /\b(a|s|q|agent)-[0-9a-f]{8}(?:-[0-9a-f]{3})?\b/g,
        (id, prefix: string) => {
          const known = ids.get(id) ?? `${prefix}-#${String(ids.size + 1)}`;
          ids.set(id, known);
          return known;
        },
      )
      .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>")
      .replaceAll(/"sha256": "[0-9a-f]{64}"/g, '"sha256": "<hash>"');
  const keep = (name: string, text: string) => {
    if (Object.hasOwn(texts, name)) throw new Error(`${name} is kept twice`);
    texts[name] = plain(text);
  };
  const run = async (...argv: string[]) => {
    const said = await runCall(coordinatorTools(session), {
      plugin: "",
      argv,
      stdin: "",
      cwd,
    });
    return `${String(said.code ?? 0)}\n${said.out ?? said.err ?? ""}`;
  };
  const execute = (plugin: string, action: string, input?: object) =>
    run(
      "execute",
      plugin,
      action,
      ...(input === undefined ? [] : ["--input", JSON.stringify(input)]),
    );
  const standing = (when: string) => {
    const { facts, personFacts, approvalGates } = session.facts();
    keep(
      `standing: ${when}`,
      JSON.stringify(
        {
          steps: actionSteps(session.planSteps()),
          facts: [...facts].sort(),
          personFacts: [...personFacts].sort(),
          approvalGates,
        },
        null,
        1,
      ),
    );
  };
  const map = (when: string) => {
    const { markdown, compact } = buildProjectMap({
      data: session.project.data,
      planSteps: session.planSteps(),
      openQuestions: session.project.openQuestions(),
      preview: undefined,
    });
    keep(`map: ${when}`, `${markdown}\n---\n${compact}`);
  };
  const write = async (path: string, text: string) => {
    const at = join(cwd, path);
    await mkdir(join(at, ".."), { recursive: true });
    await writeFile(at, text);
    return at;
  };
  /** What the last agent started was told, and the files it starts with, once its work is over. */
  const lastRun = async (name: string) => {
    const { runId, assignment, concept } = need(
      session.project.data.runs.at(-1),
    );
    while (session.run(runId).status === "running") await Bun.sleep(5);
    const root = join(session.project.root, "runs", runId, "workspace");
    const folders = await Promise.all(
      [".inputs", ".skills"].map((folder) =>
        readdir(join(root, folder), {
          recursive: true,
          withFileTypes: true,
        }).catch(() => []),
      ),
    );
    const inputs = await Promise.all(
      folders
        .flat()
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          const name = path.slice(root.length + 1);
          // A built script, which the agent runs and does not read.
          if (name.endsWith(".js")) return name;
          return `${name} ${sha256(plain(await Bun.file(path).text()))}`;
        }),
    );
    keep(`${name}: assignment (${concept ?? "no concept"})`, assignment ?? "");
    keep(`${name}: inputs`, inputs.sort().join("\n"));
    return { runId, root };
  };

  try {
    await mkdir(join(cwd, "agents"), { recursive: true });
    keep("commands", await run("--help"));
    for (const { name } of coordinatorTools(session))
      keep(`help: ${name}`, await run(name, "--help"));
    for (const [name, { agent }] of CATALOG.packages)
      keep(`prompt: ${name}`, agent.prompt);
    for (const plugin of CATALOG.plugins) {
      const { handle } = plugin.builder;
      keep(`discover: ${handle}`, await run("discover", "--plugin", handle));
      if (!("actions" in plugin)) continue;
      for (const { action } of plugin.actions)
        keep(
          `discover: ${handle} ${action}`,
          await run("discover", "--plugin", handle, "--action", action),
        );
    }
    for (const query of QUERIES)
      keep(`discover: "${query}"`, await run("discover", "--query", query));

    // Calls that are refused, with nothing in the project yet.
    keep("save: nothing", await run("files", "save"));
    keep("save: no file", await run("files", "save", join(cwd, "none.md")));
    keep("mockup: no input", await execute("designer", "mockup"));
    keep("mockup: nothing filed", await execute("designer", "mockup", MOCKUP));
    keep("review: nothing filed", await execute("designer", "review"));
    keep(
      "build: no plan",
      await execute("coder", "build", {
        instruction:
          "Build the whole running tracker from the filed documents.",
        starter: "web-app",
      }),
    );

    keep("plan", await run("set_plan", "--plan", "build-web-app"));
    const plan = need(session.project.data.plan);
    const skipped = { by: "person" as const, why: "Chosen", at: "2026-01-01" };
    await session.project.record({
      type: "plan.saved",
      plan: {
        ...plan,
        steps: plan.steps.map((step) =>
          "action" in step && REVIEWED.includes(step.action)
            ? { ...step, skipped }
            : step,
        ),
      },
    });
    const values = await write(
      "values.json",
      JSON.stringify({ "brand.guidelines": "Plain words, no slogans." }),
    );
    const document = async (kind: string) => {
      keep(
        `save: ${kind}`,
        await run(
          "files",
          "save",
          await write(`${kind}.md`, `# ${kind}\n`),
          "--kind",
          kind,
          "--title",
          kind,
          "--values",
          values,
        ),
      );
      const filed = need(session.project.artifact(kind));
      await session.project.approve(filed.artifactId, 1, "screen");
    };
    await document("problem_brief");
    await document("product_requirements");
    standing("documents approved");

    keep("mockup: started", await execute("designer", "mockup", MOCKUP));
    const first = await lastRun("mockup");
    await symlink(first.root, join(cwd, "agents", first.runId));
    const design = async (runId: string, text: string) => {
      const out = `agents/${runId}/out`;
      await write(`${out}/DESIGN.md`, `# ${text}\n`);
      await write(`${out}/index.html`, text);
      return run("files", "save", join(cwd, out), "--title", "Workbench");
    };
    keep("save: design", await design(first.runId, "one"));
    standing("design made");
    keep(
      "mockup: a new name",
      await execute("designer", "mockup", {
        ...MOCKUP,
        concepts: [{ label: "Friendly", direction: "Warm." }],
      }),
    );
    keep(
      "review: wrong input",
      await execute("designer", "review", { size: "phone" }),
    );
    const approve = async (name: string) => {
      keep(`${name}: opened`, await execute("designer", "review"));
      const { id, asked } = need(session.project.openQuestions()[0]);
      keep(`${name}: question`, JSON.stringify(asked));
      const option = need(session.project.artifact("design_option"));
      await session.answer(id, {
        output: {
          decision: "approved",
          option: option.artifactId,
          version: need(option.versions.at(-1)).version,
        },
      });
    };
    await approve("review");
    await document("build_plan");
    standing("design approved");

    keep(
      "build: started",
      await execute("coder", "build", {
        instruction:
          "Build the whole running tracker from the filed documents.",
      }),
    );
    await lastRun("build");
    await writeFile(join(session.appFolder, "index.html"), "APP");
    const how = await write(
      "run.json",
      JSON.stringify({ "stack.run": { command: "bun run dev", port: "PORT" } }),
    );
    keep(
      "save: app",
      await run("files", "save", session.appFolder, "--values", how),
    );
    standing("app built");
    map("app built");

    // Work added to the plan after the same work was done once.
    const steps = need(session.project.data.plan).steps.map((step) => ({
      id: step.id,
      title: step.title,
      ...("kind" in step
        ? { kind: step.kind }
        : { plugin: step.plugin, action: step.action, input: step.input }),
    }));
    const again = [
      ["again-mockup", "designer", "mockup"],
      ["again-review", "designer", "review"],
      ["again-look", "designer", "design-application"],
      ["again-change", "coder", "change"],
    ].map(([id, plugin, action]) => ({ id, title: id, plugin, action }));
    keep(
      "plan: more steps",
      await run("set_plan", "--steps", JSON.stringify([...steps, ...again])),
    );
    standing("steps added");
    keep(
      "change: started",
      await execute("coder", "change", {
        instruction: "Make the button on the home screen a little larger.",
      }),
    );
    await lastRun("change");

    keep("mockup: again", await execute("designer", "mockup", MOCKUP));
    const second = await lastRun("mockup again");
    await symlink(second.root, join(cwd, "agents", second.runId));
    keep("save: design again", await design(second.runId, "two"));
    standing("design changed");
    await approve("review again");
    standing("design approved again");
    map("at the end");
    keep("agents", await run("agents", "list"));
    keep("discover: at the end", await run("discover", "--query", "design"));
    keep(
      "present: started",
      await execute("presenter", "present", {
        audience: "ceo",
        decisionNeeded: "Approve the build.",
        kinds: ["problem_brief", "build_plan"],
        tone: "Plain.",
        length: "Five slides.",
        instruction: "Make a short deck that covers the problem and the plan.",
      }),
    );
    await lastRun("present");
    for (const [name, input] of [
      ["mockup: theme", { ...MOCKUP, anotherDesign: true }],
      ["mockup: idea", { ...MOCKUP, idea: true }],
      [
        "mockup: own theme",
        {
          ...MOCKUP,
          createTheme: true,
          anotherDesign: true,
          audience: "Runners.",
          screens: ["home: today's run", "history: past runs"],
          concepts: [{ label: "Lanes", direction: "Bold track lanes." }],
        },
      ],
    ] as const) {
      keep(name, await execute("designer", "mockup", input));
      await lastRun(name);
    }
    return texts;
  } finally {
    await session.close();
  }
}
