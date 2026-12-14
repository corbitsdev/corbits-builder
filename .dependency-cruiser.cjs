const { builtinModules } = require("node:module");

// The open project's areas, each with the areas it stands on. An area imports only itself, those
// areas and what sits directly in workspace; room puts the page together, so it may import every
// area and none imports it.
const WORKSPACE_AREAS = {
  design: [],
  documents: [],
  screens: ["design"],
  pane: ["design", "documents", "screens"],
  approvals: ["design", "documents", "pane", "screens"],
  app: ["design", "documents", "pane", "screens"],
  chat: ["approvals", "design", "documents", "pane", "screens"],
  sidebar: ["app", "design", "documents", "pane", "screens"],
  prompt: ["approvals", "chat", "design", "documents", "pane", "screens"],
};

// What a plugin may stand on besides its own folder: the plugin API, the plugin UI kit, the shared
// schemas and the shared packages. Everything else under packages/ belongs to the host.
const PLUGIN_PACKAGES = [
  "plugin",
  "plugin-ui",
  "schemas",
  "plan",
  "publish-contract",
  "zip",
];

// The server's top-level folders, so a plugin's domain never grows its own folder in the host.
const SERVER_FOLDERS = ["auth", "credentials", "db", "plugins", "projects", "sandbox", "settings"];

const HOST = "^(apps|packages)/";
const WORKSPACE = "^apps/web/src/pages/workspace/";
const TESTS_AND_STORIES = "\\.(test|stories|testing)\\.tsx?$";
// Files that run only at build time or describe types, never at run time.
const BUILD_ONLY = [
  TESTS_AND_STORIES,
  "\\.d\\.ts$",
  "(^|/)vite\\.config\\.ts$",
  "(^|/)\\.storybook/",
  "^scripts/",
  "^plugins/[^/]+/scripts/",
];

const workspaceAreaRules = Object.entries(WORKSPACE_AREAS).map(
  ([area, below]) => ({
    name: `web-workspace-${area}-layer`,
    comment: `The workspace's ${area} area stands only on ${
      below.length === 0 ? "what workspace shares" : below.join(", ")
    }, so the areas above it can change without it.`,
    severity: "error",
    from: { path: `${WORKSPACE}${area}/`, pathNot: TESTS_AND_STORIES },
    to: {
      path: `${WORKSPACE}[^/]+/`,
      pathNot: `${WORKSPACE}(${[area, ...below].join("|")})/`,
    },
  }),
);

module.exports = {
  forbidden: [
    {
      name: "no-circular",
      comment:
        "Modules in a cycle, even one through types alone, cannot be understood, tested or moved apart one at a time.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-orphans",
      comment:
        "A module nothing imports and that imports nothing is dead, unless the host loads it by convention or a tool reads it.",
      severity: "error",
      from: {
        orphan: true,
        pathNot: [
          ...BUILD_ONLY,
          "(^|/)\\.[^/]+\\.(c|m)?js$",
          "\\.json$",
          // Entry points the server or the sandbox starts as processes, and scripts an agent runs.
          "^apps/server/src/(main|sandbox/(shim|sandbox-run))\\.ts$",
          "^packages/isolation/src/(shim|sandbox-run)\\.ts$",
          "^plugins/[^/]+/skills/",
        ],
      },
      to: {},
    },
    {
      name: "plugin-isolation",
      comment:
        "A plugin must run without the server, the interface, the host's packages or any other plugin, so it stands only on its own folder and the shared packages.",
      severity: "error",
      from: { path: "^plugins/([^/]+)/" },
      to: {
        path: [
          "^(apps|scripts)/",
          "^packages/",
          "^plugins/([^/]+)/",
        ],
        pathNot: [
          "^plugins/$1/",
          `^packages/(${PLUGIN_PACKAGES.join("|")})/`,
        ],
      },
    },
    {
      name: "host-does-not-import-plugins",
      // A plugin can be added, renamed or removed without touching the host.
      severity: "error",
      from: { path: HOST, pathNot: TESTS_AND_STORIES },
      to: { path: "^plugins/" },
    },
    {
      name: "host-does-not-import-plugins-by-alias",
      comment:
        "Only the interface resolves the @plugins alias, and only through import.meta.glob, so a static import of it reaches a plugin unresolved by the rule above.",
      severity: "error",
      from: { path: HOST, pathNot: TESTS_AND_STORIES },
      to: { path: "^@plugins/" },
    },
    {
      name: "workspace-packages-by-name",
      comment:
        "A shared package is reached by its name, through what its package.json exports, never by a relative path into its folder.",
      severity: "error",
      from: { path: "^(apps|plugins|scripts)/" },
      // A relative path is "local" and not "aliased"; a package name resolves "aliased" or, where
      // the importer's package.json has no workspaces, "undetermined".
      to: {
        path: "^packages/",
        dependencyTypes: ["local"],
        dependencyTypesNot: ["aliased"],
      },
    },
    {
      name: "packages-apart-by-name",
      comment:
        "One package reaches another by its name, so each package can move without breaking the others' paths.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: {
        path: "^packages/",
        pathNot: "^packages/$1/",
        dependencyTypes: ["local"],
        dependencyTypesNot: ["aliased"],
      },
    },
    {
      name: "not-to-unresolvable",
      comment:
        "An import that does not resolve is a missing package, a typo or a path past what a package exports.",
      severity: "error",
      from: {},
      to: {
        couldNotResolve: true,
        pathNot: ["^@plugins/", "\\.module\\.css$", "^virtual:", "^bun(:|$)"],
      },
    },
    {
      name: "not-to-undeclared",
      comment:
        "Every package a module imports is declared in its own package.json, so it installs and runs on its own.",
      severity: "error",
      from: {},
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      name: "not-to-dev-dependency",
      comment:
        "Code that runs in the server, the interface or a plugin does not import a devDependency, which a production install leaves out.",
      severity: "error",
      from: { path: "^(apps|packages|plugins)/", pathNot: BUILD_ONLY },
      to: {
        dependencyTypes: ["npm-dev"],
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "web-shell-below-pages",
      comment:
        "The interface's shell is what every page stands on, so only the files that mount the pages reach into them.",
      severity: "error",
      from: {
        path: "^apps/web/src/[^/]+$",
        pathNot: [
          "^apps/web/src/(App\\.tsx|App\\.model\\.ts|main\\.tsx)$",
          TESTS_AND_STORIES,
        ],
      },
      to: { path: "^apps/web/src/pages/" },
    },
    {
      name: "web-page-areas-apart",
      comment:
        "Each folder under pages is an area of the interface that can change on its own; what two areas share goes directly in pages or below it.",
      severity: "error",
      from: {
        path: "^apps/web/src/pages/([^/]+)/",
        pathNot: TESTS_AND_STORIES,
      },
      to: {
        path: "^apps/web/src/pages/[^/]+/",
        pathNot: "^apps/web/src/pages/$1/",
      },
    },
    {
      name: "web-workspace-shared-below-areas",
      comment:
        "What sits directly in workspace is what its areas share, so it imports none of them.",
      severity: "error",
      from: { path: `${WORKSPACE}[^/]+$`, pathNot: TESTS_AND_STORIES },
      to: { path: `${WORKSPACE}[^/]+/` },
    },
    ...workspaceAreaRules,
    {
      name: "web-workspace-area-listed",
      comment:
        "A workspace area imports another only once WORKSPACE_AREAS places it among the areas, so a new folder there is placed before it reaches into one.",
      severity: "error",
      from: {
        path: `${WORKSPACE}([^/]+)/`,
        pathNot: [
          `${WORKSPACE}(${["room", ...Object.keys(WORKSPACE_AREAS)].join("|")})/`,
          TESTS_AND_STORIES,
        ],
      },
      to: { path: `${WORKSPACE}[^/]+/`, pathNot: `${WORKSPACE}$1/` },
    },
    {
      name: "web-models-apart-from-components",
      comment:
        "A model is what a page does and a component is how it looks, so a model takes only types from a component's file; what both need at run time sits in a plain .ts module.",
      severity: "error",
      from: { path: "^apps/web/src/.+\\.model\\.ts$" },
      to: { path: "\\.tsx$", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "no-model-importing-view",
      comment:
        "Dependencies flow strictly one way from view to model; a model never imports a view, not even for types.",
      severity: "error",
      from: { path: "^apps/web/src/.*\\.model\\.ts$" },
      to: { path: "^apps/web/src/.*\\.view\\.tsx$" },
    },
    {
      name: "server-top-level-folders-allowlisted",
      comment:
        "The server's folders are allowlisted so a plugin's domain does not grow its own backend folder in the host.",
      severity: "error",
      from: {
        path: "^apps/server/src/[^/]+/",
        pathNot: [
          `^apps/server/src/(${SERVER_FOLDERS.join("|")})/`,
          TESTS_AND_STORIES,
        ],
      },
      to: {},
    },
    {
      name: "packages-stay-below-host-and-plugins",
      comment:
        "Packages are shared building blocks, so they must not depend on the server, the interface or the plugins that use them.",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^(apps|plugins)/" },
    },
    {
      name: "schemas-stay-at-the-bottom",
      comment:
        "Schemas hold the shapes every layer reads, such as the plan's, so they depend on nothing but other schemas.",
      severity: "error",
      from: { path: "^packages/schemas/" },
      to: {
        path: "^(apps|packages|plugins)/",
        pathNot: "^packages/schemas/",
      },
    },
    {
      name: "plan-rules-above-schemas-only",
      comment:
        "The plan's rules, such as when its work is finished, are read by every layer above the schemas, so they depend on nothing but the plan's shapes.",
      severity: "error",
      from: { path: "^packages/plan/" },
      to: {
        path: "^(apps|packages|plugins)/",
        pathNot: "^packages/(plan|schemas)/",
      },
    },
    {
      name: "plugin-sdk-above-schemas-only",
      comment:
        "The plugin SDK holds shared plugin contracts and screen-placement rules read by both the server and the web interface, so it stays below plugin-ui, the host and plugins.",
      severity: "error",
      from: { path: "^packages/plugin/" },
      to: {
        path: "^(apps|packages|plugins)/",
        pathNot: "^packages/(plugin|plan|schemas|zip)/",
      },
    },
    {
      name: "plugin-ui-core-schemas-only",
      comment:
        "The plugin UI kit holds generic screen building blocks, so it may only import core host schemas and never plugin-domain schemas.",
      severity: "error",
      from: { path: "^packages/plugin-ui/" },
      to: {
        path: "^packages/schemas/src/",
        pathNot:
          "^packages/schemas/src/(artifact|plan|plugin-settings|preferences|project|questions|settings)\\.ts$",
      },
    },
    {
      name: "plugin-ui-above-plugin-and-core-schemas-only",
      comment:
        "The plugin UI kit stands only on itself, the plugin SDK, and shared schemas.",
      severity: "error",
      from: { path: "^packages/plugin-ui/" },
      to: {
        path: "^(apps|packages|plugins)/",
        pathNot: "^packages/(plugin-ui|plugin|schemas)/",
      },
    },
    {
      name: "client-core-schemas-only",
      comment:
        "The server client speaks only core host schemas and never plugin-domain schemas.",
      severity: "error",
      from: { path: "^apps/web/src/client/" },
      to: {
        path: "^packages/schemas/src/",
        pathNot:
          "^packages/schemas/src/(activity|artifact|conversation|invitation|models|plan|plugin-settings|preferences|project|project-status|questions|settings)\\.ts$",
      },
    },
    {
      name: "web-client-no-ui-or-server",
      comment:
        "The server client is a transport layer and never depends on plugins, UI kits, or other web areas.",
      severity: "error",
      from: { path: "^apps/web/src/client/" },
      to: {
        path: [
          "^plugins/",
          "^packages/plugin-ui/",
        ],
      },
    },
    {
      name: "web-screens-core-schemas-only",
      comment:
        "The workspace screens host is generic and may only import core host schemas.",
      severity: "error",
      from: {
        path: "^apps/web/src/pages/workspace/screens/",
        pathNot: TESTS_AND_STORIES,
      },
      to: {
        path: "^packages/schemas/src/",
        pathNot:
          "^packages/schemas/src/(artifact|conversation|plan|plugin-settings|preferences|project|questions|settings)\\.ts$",
      },
    },
    {
      name: "browser-files-stay-off-node",
      comment:
        "The interface bundles each plugin's definitions and views, so nothing they reach may need Node or Bun; a browser build only externalizes those modules and the page fails when it loads.",
      severity: "error",
      from: {
        path: [
          "^plugins/[^/]+/src/[^/]+/(definition\\.ts|view\\.tsx)$",
          "^apps/web/src/",
        ],
        pathNot: TESTS_AND_STORIES,
      },
      to: {
        // Core modules resolve by bare name, without the node: prefix. Each module has its own
        // pattern because one alternation of them all is refused as an unsafe regular expression.
        path: [...builtinModules.map((name) => `^${name}$`), "^bun(:|$)"],
        reachable: true,
      },
    },
  ],
  options: {
    doNotFollow: { path: "(^|/)(node_modules|vendor)/" },
    exclude: {
      path: [
        "(^|/)(dist|storybook-static)/",
        // A starter is the template a project's own code grows from, with its own packages.
        "^plugins/[^/]+/starters?/",
      ],
    },
    // dependency-cruiser's tsc parser needs TypeScript below 7, and the spike runs 7.
    parser: "swc",
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["intx-src", "import", "default", "types"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
    },
  },
};
