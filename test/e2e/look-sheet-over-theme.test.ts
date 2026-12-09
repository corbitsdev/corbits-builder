import { afterAll, beforeAll, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  chromium,
  type Browser,
  type LaunchOptions,
  type Page,
} from "@playwright/test";
import { overrideCss } from "@corbits-builder/schemas/theme-tokens";

const THEME = resolve(
  import.meta.dir,
  "../../plugins/designer/themes/friendly/designs/styles.css",
);
// Dark sets no background, so dark mode keeps the theme's own.
const LOOK = {
  light: { primary: "#111111", background: "#eeeeee" },
  dark: { primary: "#222222" },
};

// The page's root as the function run in the page reads it; tests build without the DOM library.
type PageRoot = {
  ownerDocument: {
    defaultView: {
      getComputedStyle(root: PageRoot): {
        getPropertyValue(name: string): string;
      };
    };
  };
};

let browser: Browser;
let page: Page;
let theme: string;

beforeAll(async () => {
  theme = await Bun.file(THEME).text();
  const executablePath = process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  const launch: LaunchOptions = {};
  if (executablePath) launch.executablePath = executablePath;
  browser = await chromium.launch(launch);
  page = await browser.newPage();
});

afterAll(async () => {
  await browser.close();
});

async function shown(
  system: "light" | "dark",
  pageClass: string,
  sheet: string,
) {
  await page.emulateMedia({ colorScheme: system });
  await page.setContent(
    `<html class="${pageClass}"><head><style>${theme}</style><style>${sheet}</style></head></html>`,
  );
  return page.locator("html").evaluate((root: PageRoot) => {
    const style = root.ownerDocument.defaultView.getComputedStyle(root);
    return {
      primary: style.getPropertyValue("--primary").trim(),
      background: style.getPropertyValue("--background").trim(),
    };
  });
}

test.each([
  ["light", "", "light"],
  ["light", "light", "light"],
  ["light", "dark", "dark"],
  ["dark", "", "dark"],
  ["dark", "light", "light"],
  ["dark", "dark", "dark"],
] as const)(
  "a %s system with the page class '%s' shows the look's %s scheme over the theme",
  async (system, pageClass, scheme) => {
    const own = await shown(system, pageClass, "");
    const expected = {
      light: LOOK.light,
      dark: { primary: LOOK.dark.primary, background: own.background },
    };
    expect(await shown(system, pageClass, overrideCss(LOOK))).toEqual(
      expected[scheme],
    );
  },
);
