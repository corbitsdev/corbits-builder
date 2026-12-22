import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "coder",
  label: "Coder",
  description:
    "Builds the project's code the first time, whatever it is, and changes code it has.",
  when: "The project's code needs building the first time, or the person wants its code changed.",
  agents: {
    coder: {
      prompt: "./prompt.md",
      skills: "./skills",
      workspace: "./src/workspace.ts",
      inputs: "./src/workspace-map.ts",
      files: "app",
    },
  },
  starters: {
    coder: "./src/start.ts",
  },
  appStarters: {
    "web-app": {
      about:
        "A web app with a server: a Bun workspace with client/ (Vite, React, React Router, TanStack Query, Tailwind CSS v4, @corbits/react-ui), server/ (Hono, data in JSON files) and packages/shared (zod schemas).",
      folder: "assets/starters/web-app",
      run: {
        command: "bun run dev",
        port: "CLIENT_PORT",
        extraPorts: ["PORT"],
      },
      production: {
        install: "bun install --frozen-lockfile",
        build: "bun run build",
        start: "bun run start",
        port: "PORT",
        data: ["server/data"],
      },
      setup: "bun install --frozen-lockfile",
    },
    bare: {
      about:
        "Any other TypeScript project on Bun, such as a command-line tool, library or service: one package with tests, no framework.",
      folder: "assets/starters/bare",
      setup: "bun install --frozen-lockfile",
    },
  },
  actions: {
    build: {
      requires: [["!app_exists"]],
      returns: ["app_exists"],
      reads: ["brand.guidelines"],
      writes: [
        "stack.language",
        "stack.starter",
        "stack.run",
        "stack.production",
      ],
      start: { workflow: "coder", correlation: "coder", app: "new" },
    },
    change: {
      requires: [["app_exists"]],
      returns: [],
      reads: ["brand.guidelines", "stack.language"],
      writes: ["stack.language", "stack.run", "stack.production"],
      start: {
        workflow: "coder",
        correlation: "coder-change",
        app: "existing",
      },
    },
  },
  facts: {
    app_exists: "the project has code, built or imported",
    "!app_exists": "the project has no code yet",
  },
  values: {
    "stack.language": {
      about:
        "The language the project's code is written in, such as TypeScript.",
      type: "text",
    },
    "stack.starter": {
      about:
        "The starter the code began from, web-app or bare, saved by Builder with that starter's stack.run and stack.production. Code begun from an empty folder has none.",
      type: "text",
    },
    "stack.run": {
      about:
        'How Builder starts the app while the person looks at it: { "command", "port": the variable naming the port it answers on, "waitFor": a line it prints once ready, if any, "extraPorts": other variables that each get a free port }. Builder restarts it only when this changes or, after it exits, when a file changes, so the command reloads changed files itself, like a dev server.',
      type: "json",
      whenSaved: {
        "design.form-factor":
          'A project with several apps names each: { "targets": { "watch": { "folder": "apps/watch", "command", "port" } }, "shown": the one the Preview opens }; saving one target keeps the others.',
      },
    },
    "stack.production": {
      about:
        'How the app runs once published: { "install", "build", "start": commands run in order at the root of a fresh copy of the saved code, "port": the variable naming the port it answers on, "data": folders holding what people entered, kept across releases }.',
      type: "json",
    },
  },
});
