/**
 * Third-party work that npm license metadata does not cover: packages whose
 * behaviour Builder re-states in its own code, and binaries fetched at run
 * time. `license` is the one THIRD_PARTY_NOTICES.md copies from the work's
 * LICENSE file; where none was obtained it is null and the link is the only
 * authority.
 */
export type OpenSourceKind = "reexpressed" | "binary";

export interface OpenSourceNotice {
  name: string;
  use: string;
  kind: OpenSourceKind;
  /** SPDX id confirmed from a LICENSE file in this repository, or null. */
  license: string | null;
  link: string;
}

export const openSourceNotices: readonly OpenSourceNotice[] = [
  {
    name: "@corbits/openai-responses 0.2.4",
    use: "The OpenAI Responses dialect of the model providers.",
    kind: "reexpressed",
    license: "LGPL-2.1-only",
    link: "https://www.npmjs.com/package/@corbits/openai-responses/v/0.2.4",
  },
  {
    name: "@corbits/codex-provider 0.1.5",
    use: "The Codex sign-in model provider.",
    kind: "reexpressed",
    license: "LGPL-2.1-only",
    link: "https://www.npmjs.com/package/@corbits/codex-provider/v/0.1.5",
  },
  {
    name: "@corbits/xai-provider 0.1.6",
    use: "The xAI sign-in model provider.",
    kind: "reexpressed",
    license: "LGPL-2.1-only",
    link: "https://www.npmjs.com/package/@corbits/xai-provider/v/0.1.6",
  },
  {
    name: "@corbits/oauth-core 0.3.4",
    use: "Signing in to model providers and plugins with OAuth.",
    kind: "reexpressed",
    license: "LGPL-2.1-only",
    link: "https://www.npmjs.com/package/@corbits/oauth-core/v/0.3.4",
  },
  {
    name: "@corbits/artifacts 0.3.0",
    use: "The interface of the document store.",
    kind: "reexpressed",
    license: "LGPL-2.1-only",
    link: "https://www.npmjs.com/package/@corbits/artifacts/v/0.3.0",
  },
  {
    name: "Sandbox Runtime",
    use: "Fences the build sandbox's files and network.",
    kind: "binary",
    license: "Apache-2.0",
    link: "https://github.com/anthropics/sandbox-runtime",
  },
  {
    name: "Playwright MCP",
    use: "Lets agents drive a browser.",
    kind: "binary",
    license: "Apache-2.0",
    link: "https://github.com/microsoft/playwright-mcp",
  },
  {
    name: "ripgrep",
    use: "Fast file search for agents, fetched by @vscode/ripgrep (MIT). Used under MIT, elected from its Unlicense or MIT dual license.",
    kind: "binary",
    license: "MIT",
    link: "https://github.com/BurntSushi/ripgrep",
  },
  {
    name: "Chrome for Testing headless shell",
    use: "The browser that checks what was built and takes its pictures.",
    kind: "binary",
    license: null,
    link: "https://googlechromelabs.github.io/chrome-for-testing/",
  },
];
