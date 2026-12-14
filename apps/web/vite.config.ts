import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";
import { readWebEnvironment } from "./environment.ts";
import { productName } from "./src/config.ts";
import packageJson from "./package.json" with { type: "json" };

const { UI_PORT, UI_SERVER_ORIGIN } = readWebEnvironment();

export default defineConfig({
  plugins: [
    react({ babel: { plugins: ["babel-plugin-react-compiler"] } }),
    {
      name: "product-name-title",
      transformIndexHtml: (html: string) =>
        html.replace("%PRODUCT_NAME%", productName),
    },
  ],
  define: { __BUILDER_VERSION__: JSON.stringify(packageJson.version) },
  resolve: {
    // Interchange ships its packages as source; the server and tests read them the same way.
    conditions: ["intx-src", ...defaultClientConditions],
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
