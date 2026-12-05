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

const WORKSPACE = "^apps/web/src/pages/workspace/";
const TESTS_AND_STORIES = "\\.(test|stories|testing)\\.tsx?$";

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
      name: "plugin-isolation",
      comment:
        "A plugin must run without the hub, the host or any other plugin, so it may only depend on shared packages.",
      severity: "error",
      from: { path: "^plugins/([^/]+)/" },
      to: {
        path: ["^apps/", "^packages/plugin-host/", "^plugins/([^/]+)/"],
        pathNot: "^plugins/$1/",
      },
    },
    {
      name: "apps-and-workflows-do-not-import-plugins",
      // A plugin can be added, renamed or removed without touching an app.
      severity: "error",
      from: { path: "^(apps|workflows)/" },
      to: { path: "^plugins/" },
    },
    {
      name: "apps-and-workflows-do-not-import-plugins-by-alias",
      comment:
        "Only the interface resolves the @plugins alias, so these imports reach a plugin unresolved by the rule above; tests and stories may load a real plugin as a fixture.",
      severity: "error",
      from: {
        path: "^(apps|workflows)/",
        pathNot: "\\.(test|stories|testing)\\.tsx?$",
      },
      to: { path: "^@plugins/" },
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
          "\\.(test|stories|testing)\\.tsx?$",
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
        pathNot: "\\.(test|stories|testing)\\.tsx?$",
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
      name: "plugin-host-only-from-hub",
      comment:
        "The plugin host is the hub's loader; anything else importing it would couple itself to how plugins load.",
      severity: "error",
      from: { pathNot: "^(apps/hub/|packages/plugin-host/)" },
      to: { path: "^packages/plugin-host/" },
    },
    {
      name: "agent-director-no-compaction",
      comment:
        "The agent director accepts compaction as a pluggable policy and must not import agent-compaction directly.",
      severity: "error",
      from: { path: "^packages/agent-director/", pathNot: "\\.test\\.tsx?$" },
      to: { path: "^packages/agent-compaction/" },
    },
    {
      name: "agent-compaction-no-director",
      comment:
        "Agent compaction strategies are standalone and must not depend on the agent director.",
      severity: "error",
      from: { path: "^packages/agent-compaction/" },
      to: { path: "^packages/agent-director/" },
    },
    {
      name: "approval-package-assembly-stands-alone",
      comment:
        "Approval-package validation and assembly takes everything it reads as arguments, so it can move into a plugin: in the hub it reaches only wording, JSON parsing and the error it throws, and it reaches no route, database or artifact storage.",
      severity: "error",
      from: { path: "^apps/hub/src/artifacts/approval-package\\.ts$" },
      to: {
        path: [
          "^apps/hub/src/",
          "(^|/)node_modules/(hono|hono-openapi|drizzle-orm|@corbits/artifacts)/",
          "^vendor/interchange/packages/(db|hub-api)/",
        ],
        pathNot:
          "^apps/hub/src/(config/approval-rounds|lib/json|projects/errors)\\.ts$",
      },
    },
    {
      name: "environment-read-in-environment-ts",
      comment:
        "Each process holds every variable it reads in one environment.ts, so only those files read through the environment package.",
      severity: "error",
      from: {
        pathNot: [
          "(^|/)environment\\.ts$",
          "^packages/environment/",
          "\\.test\\.tsx?$",
        ],
      },
      to: {
        path: "^packages/environment/src/",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "environment-not-in-browser",
      comment:
        "The environment package reads process.env, so neither the interface's browser code nor a package it bundles imports it; apps/web/environment.ts and vite.config.ts run in Node and may.",
      severity: "error",
      from: {
        path: "^(apps/web/src|packages/(client|plugin|plugin-ui|schemas))/",
      },
      to: { path: "^packages/environment/" },
    },
    {
      name: "hub-environment-read-by-entry-points",
      comment:
        "The hub's entry points read the environment once and pass it down; any other module takes the settings it needs as arguments, so it imports only the environment's types.",
      severity: "error",
      from: {
        path: "^apps/hub/src/",
        pathNot: [
          "^apps/hub/src/(server|migrate|setup)\\.ts$",
          "\\.test\\.ts$",
        ],
      },
      to: {
        path: "^apps/hub/src/environment\\.ts$",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "packages-stay-below-apps-and-plugins",
      comment:
        "Packages are shared building blocks, so they must not depend on the apps or plugins that use them.",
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
        path: "^(apps|packages|plugins|workflows)/",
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
        path: "^(apps|packages|plugins|workflows)/",
        pathNot: "^packages/(plan|schemas)/",
      },
    },
    {
      name: "plugin-sdk-above-schemas-only",
      comment:
        "The plugin SDK holds shared plugin contracts and screen-placement rules read by both the hub and the web interface, so it stays below plugin-host, plugin-ui, apps and plugins.",
      severity: "error",
      from: { path: "^packages/plugin/" },
      to: {
        path: "^(apps|packages|plugins|workflows)/",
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
        path: "^(apps|packages|plugins|workflows)/",
        pathNot: "^packages/(plugin-ui|plugin|schemas)/",
      },
    },
    {
      name: "client-core-schemas-only",
      comment:
        "The hub client speaks only core host schemas and never plugin-domain schemas.",
      severity: "error",
      from: { path: "^packages/client/" },
      to: {
        path: "^packages/schemas/src/",
        pathNot:
          "^packages/schemas/src/(activity|artifact|conversation|invitation|models|plan|plugin-settings|preferences|project|project-status|questions|settings)\\.ts$",
      },
    },
    {
      name: "packages-client-no-ui-or-server",
      comment:
        "The hub client is a transport layer and never depends on apps, plugins, workflows, UI kits, or server-only packages.",
      severity: "error",
      from: { path: "^packages/client/" },
      to: {
        path: [
          "^(apps|plugins|workflows)/",
          "^packages/(plugin-host|plugin-ui|environment|agent-director|agent-compaction)/",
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
      name: "hub-top-level-folders-allowlisted",
      comment:
        "Top-level folders under apps/hub/src/ are allowlisted so plugins do not add new domain backend directories to the hub.",
      severity: "error",
      from: {
        path: "^apps/hub/src/[^/]+/",
        pathNot:
          "^apps/hub/src/(answers|artifacts|audit|auth|builds|config|credentials|db|http|inference|invitations|lib|live-app|mail|middleware|plans|plugins|projects|provisioning|settings|sidecar|skills|telemetry|values|workflows)/",
      },
      to: {},
    },
    {
      name: "hub-plugins-loader-stays-domain-free",
      comment:
        "The hub's plugin loader stays free of domain-specific backend modules.",
      severity: "error",
      from: { path: "^apps/hub/src/plugins/", pathNot: "\\.test\\.ts$" },
      to: { path: "^apps/hub/src/(live-app|invitations|provisioning)/" },
    },
    {
      name: "no-orphan-schemas",
      comment:
        "Every schema module under packages/schemas/src/ must be imported somewhere so dead plugin-domain schemas do not linger.",
      severity: "error",
      from: {
        path: "^packages/schemas/src/",
        pathNot: "\\.test\\.ts$|index\\.ts$",
        orphan: true,
      },
      to: {},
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
        pathNot: "\\.(test|stories|testing)\\.tsx?$",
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
        "^(apps|packages|plugins|workflows)/(dist|storybook-static)/",
        "^(apps|packages|plugins|workflows)/.*/(dist|storybook-static)/",
      ],
    },
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["intx-src", "import", "default", "types"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
    },
  },
};
