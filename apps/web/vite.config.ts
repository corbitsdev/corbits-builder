import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { readWebEnvironment } from "./environment.ts";
import { productName } from "./src/config.ts";
import packageJson from "./package.json" with { type: "json" };

const { UI_PORT, UI_SERVER_ORIGIN, BUILDER_BUILD_VERSION } =
  readWebEnvironment();

// The commit the interface is built from, so a report can tell a stale tab from a newer server. A
// build outside a git checkout does not know it.
function buildCommit(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    {
      name: "product-name-title",
      transformIndexHtml: (html: string) =>
        html.replace("%PRODUCT_NAME%", productName),
    },
  ],
  define: {
    __BUILDER_VERSION__: JSON.stringify(
      BUILDER_BUILD_VERSION ?? packageJson.version,
    ),
    __BUILDER_COMMIT__: JSON.stringify(buildCommit()),
    __BUILDER_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: {
      "@plugins": fileURLToPath(new URL("../../plugins", import.meta.url)),
    },
  },
  // main.tsx awaits the persisted query cache before the first render.
  build: { target: "es2022" },
  server: {
    port: UI_PORT,
    // The server trusts exactly this origin, so a taken port fails instead of moving.
    strictPort: true,
    proxy: {
      "/api": {
        target: UI_SERVER_ORIGIN,
        changeOrigin: true,
        timeout: 0,
        proxyTimeout: 0,
        configure(proxy) {
          proxy.on("proxyReq", function forwardServerOrigin(proxyReq) {
            proxyReq.setHeader("origin", UI_SERVER_ORIGIN);
          });
        },
      },
    },
  },
});
