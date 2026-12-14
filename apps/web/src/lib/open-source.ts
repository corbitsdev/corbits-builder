export type OpenSourceKind = "vendored" | "binary" | "patched";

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
    name: "Interchange",
    use: "Keeps Builder's work going behind the scenes: passing on your messages, waiting for your approvals and carrying each step through.",
    kind: "vendored",
    license: "LGPL-2.1-only",
    link: "https://github.com/faremeter/interchange/blob/19d89be64de634ea6e0ecfbfa7036d3ced6f8bef/LICENSE",
  },
  {
    name: "@corbits/mcp",
    use: "Connects Builder to outside tools. Builder carries a small change of its own to it.",
    kind: "patched",
    license: "LGPL-2.1-only",
    link: "https://github.com/corbitsdev/corbits-mcp",
  },
  {
    name: "Sandbox Runtime",
    use: "Keeps what Builder runs inside its own files and network.",
    kind: "binary",
    license: "Apache-2.0",
    link: "https://github.com/anthropics/sandbox-runtime",
  },
  {
    name: "Playwright MCP",
    use: "Lets Builder use a web browser to try what it made.",
    kind: "binary",
    license: "Apache-2.0",
    link: "https://github.com/microsoft/playwright-mcp",
  },
  {
    name: "ripgrep",
    use: "Searches files quickly for Builder, fetched by @vscode/ripgrep (MIT). Used under MIT, elected from its Unlicense or MIT dual license.",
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
