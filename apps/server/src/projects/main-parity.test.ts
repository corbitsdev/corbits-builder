import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCall } from "@corbits-builder/isolation/host";
import { type } from "arktype";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { mainTexts } from "./main-texts.ts";
import { openTestSession } from "./session-mbt-harness.ts";

const Texts = type({ "[string]": "string" });

let forwarder: Forwarder;
let dataDirectory: string;

beforeAll(async () => {
  await migrate();
  dataDirectory = await mkdtemp(join(tmpdir(), "builder-main-parity-"));
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});

afterAll(async () => {
  forwarder.stop();
  await rm(dataDirectory, { recursive: true, force: true });
});

const FORM_FACTOR_FIELD = `  formFactor     Only for something other than a web page in a browser, such as a phone app, watch app or desktop window: before the first design, save the kinds of screen it is for with builder files save --values <json file>, such as {"design.form-factor":[{"is":"phone-app","platform":"ios"}]}. Then give the one this design is for here, such as phone-app, when that value lists several.\n`;

// All that a project with no form factor saved reads beyond main: what is here now, and what main has
// in its place. Anything else that differs is a regression.
const ADDED: Readonly<Record<string, readonly (readonly [string, string])[]>> =
  {
    "discover: designer": [[FORM_FACTOR_FIELD, ""]],
    "discover: designer mockup": [[FORM_FACTOR_FIELD, ""]],
    "help: files": [
      [
        "  save --values <json file>   the project values in that JSON file alone, with no file for the person\n",
        "",
      ],
      ["--path <string>", "--path <string, required>"],
      ['"required":["operation"]', '"required":["operation","path"]'],
    ],
  };

test("a project with no form factor saved gives a model the texts main does, word for word", async () => {
  const main = Texts.assert(
    await Bun.file(join(import.meta.dir, "fixtures/main-texts.json")).json(),
  );
  const now = await mainTexts(dataDirectory, forwarder);
  for (const [name, additions] of Object.entries(ADDED))
    for (const [here, there] of additions) {
      const text = now[name] ?? "";
      expect(text.split(here)).toHaveLength(2);
      now[name] = text.replace(here, there);
    }
  expect(Object.keys(now)).toEqual(Object.keys(main));
  for (const [name, text] of Object.entries(main))
    expect(now[name], name).toBe(text);
});

test("saving a form factor brings its words back beside main's", async () => {
  const { session } = await openTestSession({
    projectId: "proj-form-factor-words",
    dataDirectory,
    forwarder,
  });
  const cwd = session.coordinatorWorkspace;
  const builder = async (...argv: string[]) => {
    const said = await runCall(coordinatorTools(session), {
      plugin: "",
      argv,
      stdin: "",
      cwd,
    });
    return said.out ?? said.err ?? "";
  };
  const read = async () =>
    [
      await builder("discover", "--plugin", "designer"),
      await builder("discover", "--plugin", "guided-design"),
      await builder("discover", "--plugin", "coder"),
      await builder("discover", "--query", "design for a menu bar"),
      await builder("preview", "--help"),
    ].join("\n");
  const words = [
    "has every screen at that form factor's sizes",
    "shows every design that waits for approval",
    "makes and files a design for each",
    "The entries of design.form-factor this work is for.",
    "Builder gives the agent the project's design.form-factor,",
    "- create-form-factor:",
    "--target <string>",
  ];
  try {
    const before = await read();
    for (const word of words) expect(before).not.toContain(word);
    await mkdir(cwd, { recursive: true });
    const values = join(cwd, "values.json");
    await writeFile(
      values,
      JSON.stringify({ "design.form-factor": [{ is: "watch-app" }] }),
    );
    await builder("files", "save", "--values", values);
    const after = await read();
    for (const word of words) expect(after).toContain(word);
  } finally {
    await session.close();
  }
});
