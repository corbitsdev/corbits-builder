import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolCall } from "@intx/types/runtime";
import {
  PACKAGE_INSTALL_TOOL,
  PLANNED_INSTALL_TOOL,
} from "@corbits-builder/schemas/package-install";
import { preapprovedPackages } from "../artifacts/approvals.ts";
import { createPackageGate, installsPackages } from "./package-install.ts";
import { createSidecarCodingTools } from "./coding-tool-dispatch.ts";

const plan = (packages: string[]) =>
  [
    "# Build plan",
    "## In short",
    "- A booking app.",
    "## Packages",
    ...packages.map((spec) => `- \`${spec}\` for the timetable.`),
    "## Phases",
    "- `not-a-package-line` is not in the Packages section.",
  ].join("\n");

// A build plan approved at version 1 and revised to version 2, not yet approved.
const documents = [
  { kind: "build_plan", approvedVersion: 1 },
  { kind: "design", approvedVersion: 1 },
];
const versions: Record<number, string> = {
  1: plan(["xlsx@0.18.5", "date-fns"]),
  2: plan(["xlsx@0.18.5", "date-fns", "lodash@4.17.21"]),
};
const approved = async (document: { kind: string; approvedVersion: number }) =>
  document.kind === "design" ? "{}" : versions[document.approvedVersion];

const workspaces: string[] = [];
afterAll(() =>
  Promise.all(
    workspaces.map((path) => rm(path, { recursive: true, force: true })),
  ),
);

// Each gate gets its own workspace, holding packageJson when one is given.
function gate(installs: "allow" | "ask" | "deny", packageJson?: object) {
  const workspace = mkdtempSync(join(tmpdir(), "package-gate-"));
  workspaces.push(workspace);
  if (packageJson)
    writeFileSync(join(workspace, "package.json"), JSON.stringify(packageJson));
  const commands: string[] = [];
  const packageGate = createPackageGate(
    async () => workspace,
    {
      run: async (call) => {
        commands.push(String(call.arguments["command"]));
        return { callId: call.id, content: "installed" };
      },
    },
    () => preapprovedPackages(installs, documents, approved),
  );
  const install = (packages: string[], tool = PLANNED_INSTALL_TOOL) =>
    packageGate.run(
      {
        id: "call-1",
        name: tool,
        arguments: { workspace: "server", packages },
      } satisfies ToolCall,
      AbortSignal.timeout(1000),
    );
  const shellRefusal = async (command: string) => {
    const refused = await packageGate.refuseShell(
      { id: "call-1", name: "run_shell", arguments: { command } },
      AbortSignal.timeout(1000),
    );
    if (!refused) return undefined;
    return JSON.parse(String(refused.content)).code;
  };
  return { commands, install, shellRefusal };
}

test("only install_packages waits for the person; the approved plan's install does not", () => {
  const declared = createSidecarCodingTools({
    role: "coder",
    approval: "allow",
    workspace: {
      kind: "app",
      commands: {},
      commandModules: {},
      pageWatcher: "",
      kit: "",
    },
    packageInstall: "ask",
  }).definitions;
  expect(declared).toContainEqual({
    name: PACKAGE_INSTALL_TOOL,
    approval: "ask",
  });
  expect(declared).toContainEqual({ name: PLANNED_INSTALL_TOOL });
});

test("packages the approved plan names install at its pin without asking, and say so", async () => {
  const { commands, install } = gate("ask");
  const result = await install(["xlsx", "date-fns@4.1.0"]);
  expect(result.isError).toBeUndefined();
  expect(commands).toEqual([
    "bun add --exact --cwd 'server' 'xlsx@0.18.5' 'date-fns@4.1.0'",
  ]);
  expect(result.content).toContain(
    "allowed by the approved build plan, without asking the person",
  );
});

test("a package the plan does not name, or another version than it pins, waits for the person", async () => {
  const { commands, install } = gate("ask");
  const result = await install(["left-pad", "xlsx@0.17.0"]);
  expect(result.isError).toBe(true);
  expect(commands).toEqual([]);
  expect(JSON.parse(String(result.content))).toMatchObject({
    code: "package_not_planned",
    packages: ["left-pad", "xlsx@0.17.0"],
  });

  const mixed = await install(["date-fns", "left-pad"]);
  expect(commands).toEqual(["bun add --exact --cwd 'server' 'date-fns'"]);
  expect(mixed.content).toContain(
    `Not installed: left-pad, which the approved build plan does not name at that version; install them with ${PACKAGE_INSTALL_TOOL}.`,
  );
});

test("a run whose installs are denied installs nothing the plan names", async () => {
  const { commands, install } = gate("deny");
  expect((await install(["xlsx"])).isError).toBe(true);
  expect(commands).toEqual([]);
  expect(await preapprovedPackages(undefined, documents, approved)).toEqual({
    installsFreely: false,
    documents: [],
  });
});

test("the list is the approved version's, so a revision not yet approved pre-approves nothing new", async () => {
  expect(await preapprovedPackages("ask", documents, approved)).toEqual({
    installsFreely: false,
    documents: [{ kind: "build_plan", packages: ["xlsx@0.18.5", "date-fns"] }],
  });
  const { commands, install } = gate("ask");
  expect((await install(["lodash@4.17.21"])).isError).toBe(true);
  expect(commands).toEqual([]);
  // A document with no approved version declares nothing.
  expect(
    await preapprovedPackages("ask", documents, async () => undefined),
  ).toEqual({ installsFreely: false, documents: [] });
});

test("a bare bun install takes a hand-added package only while the run installs freely", async () => {
  const handAdded = { dependencies: { "date-fns": "4.1.0" } };
  expect(
    await gate("allow", handAdded).shellRefusal("bun install"),
  ).toBeUndefined();
  expect(await gate("ask", handAdded).shellRefusal("bun install")).toBe(
    "package_install_refused",
  );
});

test("an install whose flags come before its subcommand is told from a command that installs nothing", () => {
  for (const command of [
    "bun --cwd client install",
    "bun --filter app install",
    "cd client && bun --cwd . install",
    "npm --prefix client install",
  ])
    expect([command, installsPackages(command)]).toEqual([command, true]);
  for (const command of ["bun --cwd client run build", "bun --watch test"])
    expect([command, installsPackages(command)]).toEqual([command, false]);
});

test("an install another shell is given, one run by its path, and the project's install script are each told as an install", () => {
  for (const command of [
    'sh -c "bun install"',
    "sh -c 'bun add left-pad'",
    'bash -c "cd client && npm install"',
    "/usr/local/bin/bun add left-pad",
    "./node_modules/.bin/npm install",
    "bun run install",
    "(bun install)",
    "bun install; ls",
  ])
    expect([command, installsPackages(command)]).toEqual([command, true]);
  for (const command of ["bun run build", "ls /usr/local/bin/bun"])
    expect([command, installsPackages(command)]).toEqual([command, false]);
});

test("a command line is read word by word, so an install is told by the program that runs and not by what a word holds", async () => {
  const refused = "package_install_refused";
  // The command, whether it installs, and what a run that installs freely is refused with.
  const rows: [string, boolean, string?][] = [
    ["cat scripts/npx", false],
    ['rg "npm install" README.md', false],
    ["echo 'bun add left-pad' | tee notes.txt", false],
    ['git commit -m "use \\`bun add\\` (not npm install)"', false],
    ["bash scripts/build.sh", false],
    ["bun --cwd ./client add left-pad", true],
    ['"/usr/local/bin/bun" add left-pad', true],
    ['bun --cwd "client app" add left-pad', true],
    ['sh -c "bun install"', true],
    ['sh -c "bun add left-pad"', true],
    ['b"u"n add left-pad', true],
    ["bun \\\n  add left-pad", true],
    ["NODE_ENV=production bun add left-pad > /tmp/out 2>&1", true],
    ["bun install 2>&1 | tail -5", true],
    ["if true; then bun add left-pad; fi", true],
    ["env CI=1 bun add left-pad", true],
    ["env -u NODE_ENV bun add left-pad", true],
    ["bash -ce 'bun add left-pad'", true],
    ["# don't skip this\nbun add left-pad", true],
    ["bun add left-pad>/dev/null", true],
    ["bun install --cwd ./client", true],
    ["bun install --cache-dir /tmp/cache", true],
    ["# it's a note\nbun add left-pad\n# it's done", true],
    ["echo done # bun add left-pad", false],
    ["sh -c -e 'bun add left-pad'", true],
    ["eval 'bun add left-pad'", true],
    ['bun --cwd "$(pwd)" add left-pad', true, refused],
    [
      "npm --registry=https://example.com install left-pad",
      true,
      "package_source_refused",
    ],
    ["bun install `echo left-pad`", true, refused],
    ['echo "$(bun add left-pad)"', true, refused],
    ["bun install --frozen-lockfile ../thing", true, "package_source_refused"],
    [
      "bun add --registry=https://example.com left-pad",
      true,
      "package_source_refused",
    ],
    ['sh -c \'bash -c "zsh -c \\"npx cowsay\\""\'', true, refused],
    ['sh -c "sh -c \'sh -c \\"sh -c ls\\"\'"', true, refused],
  ];
  const free = gate("allow");
  const asking = gate("ask", { dependencies: { "date-fns": "4.1.0" } });
  for (const [command, installs, refusal] of rows) {
    expect([
      command,
      installsPackages(command),
      await free.shellRefusal(command),
    ]).toEqual([command, installs, refusal]);
    expect([command, await asking.shellRefusal(command)]).toEqual([
      command,
      installs ? (refusal ?? refused) : undefined,
    ]);
  }
});

test("the shell refuses an install with flags first, in another shell or by its path as it refuses a plain one", async () => {
  const { shellRefusal } = gate("ask");
  for (const command of [
    "bun --cwd client add left-pad",
    "bun --filter app install",
    "npm --prefix client install left-pad",
    "cd client && bun --cwd . add left-pad",
    'sh -c "bun add left-pad"',
    'sh -c "npm install"',
    "/usr/local/bin/bun add left-pad",
    // A package after a flag, or after a folder named as a subcommand is, is still a package.
    "bun install --frozen-lockfile left-pad",
    "bun --cwd run install left-pad",
  ])
    expect([command, await shellRefusal(command)]).toEqual([
      command,
      "package_install_refused",
    ]);

  // A wrapped bare install is checked against package.json like a plain one.
  const handAdded = { dependencies: { "date-fns": "4.1.0" } };
  for (const command of [
    'sh -c "bun install"',
    "bun run install",
    "bun install --cwd ./client 2>&1",
    "bun install --cwd=./client",
  ]) {
    expect([command, await shellRefusal(command)]).toEqual([
      command,
      undefined,
    ]);
    expect([
      command,
      await gate("ask", handAdded).shellRefusal(command),
    ]).toEqual([command, "package_install_refused"]);
  }

  // Flags first do not make a remote runner an install that a free run may do.
  const free = gate("allow");
  expect(await free.shellRefusal("bun --cwd client add left-pad")).toBe(
    undefined,
  );
  for (const command of [
    "bun --cwd client x cowsay",
    "npm --prefix client exec cowsay",
    "bun --cwd client add github:someone/thing",
  ])
    expect([command, await free.shellRefusal(command)]).not.toEqual([
      command,
      undefined,
    ]);
});

test("installsFreely allows unplanned packages via install_planned_packages and safe shell registry adds", async () => {
  const free = gate("allow");
  const planned = await free.install(["left-pad", "xlsx@0.17.0"]);
  expect(planned.isError).toBeUndefined();
  expect(free.commands).toEqual([
    "bun add --exact --cwd 'server' 'left-pad' 'xlsx@0.17.0'",
  ]);

  expect(await free.shellRefusal("bun add date-fns")).toBeUndefined();
  expect(
    await free.shellRefusal("bun add --cwd server -D @slack/web-api@7.0.0 zod"),
  ).toBeUndefined();
  expect(await free.shellRefusal("cd server && bun add zod")).toBeUndefined();

  // Ask and deny still block shell registry adds.
  expect(await gate("ask").shellRefusal("bun add date-fns")).toBe(
    "package_install_refused",
  );
  expect(await gate("deny").shellRefusal("bun add date-fns")).toBe(
    "package_install_refused",
  );
});

test("every install refuses non-registry sources, remote runners, and shell bypasses even when installsFreely is on", async () => {
  const { commands, shellRefusal } = gate("allow");
  for (const unsafeSource of [
    "bun add github:someone/thing",
    "bun add left-pad@github:someone/thing",
    "bun add https://example.com/thing.tgz",
    "bun add left-pad@https://example.com/thing.tgz",
    "bun add file:../thing",
    "bun add left-pad@file:../thing",
    "bun add ../thing",
    "bun add zod && bun add github:a/b",
    "bun add zod || bun add file:../x",
  ]) {
    expect(await shellRefusal(unsafeSource)).toBe("package_source_refused");
  }
  for (const refusedCommand of [
    "npx some-tool",
    "bunx some-tool",
    "bun create next-app",
    "bun upgrade",
    "bun add zod && bun create foo",
    "bun add $(echo github:a/b)",
    "bun add `echo github:a/b`",
  ]) {
    expect(await shellRefusal(refusedCommand)).toBe("package_install_refused");
  }
  expect(commands).toEqual([]);
  for (const packageJson of [
    { dependencies: { thing: "github:someone/thing" } },
    { dependencies: { thing: "https://example.com/thing.tgz" } },
    { dependencies: { thing: "file:../thing" } },
    { overrides: { "date-fns": "file:../thing" } },
    { resolutions: { "date-fns": "github:someone/thing" } },
    // Bun still installs from a package.json whose name is not a string.
    { name: 5, dependencies: { thing: "file:../thing" } },
  ]) {
    const outside = gate("allow", packageJson);
    expect(await outside.shellRefusal("bun install")).toBe(
      "package_source_refused",
    );
    expect(await outside.shellRefusal("bun add zod")).toBe(
      "package_source_refused",
    );
    expect((await outside.install(["zod"], PACKAGE_INSTALL_TOOL)).isError).toBe(
      true,
    );
    expect(outside.commands).toEqual([]);
  }
});
