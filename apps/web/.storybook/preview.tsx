import { useEffect, type ReactNode } from "react";
import { ThemeProvider, useTheme } from "@corbits/react-ui";
import type { Preview } from "@storybook/react-vite";
import { Toaster } from "sonner";
// The same order main.tsx imports them in: the library's sheet, then ours.
import "@corbits/react-ui/styles.css";
import "../src/styles.css";
// The plugins' roles and screens, as main.tsx installs them, so a hand-off reads as its specialist.
import "../src/pages/workspace/screens/screen-files.ts";

type Mode = "light" | "dark";

// Follows the toolbar instead of the stored preference, so a story renders
// in the mode the reviewer picked.
function Mode({ mode, children }: { mode: Mode; children: ReactNode }) {
  const { setMode, resolvedMode } = useTheme();
  useEffect(() => setMode(mode), [mode, setMode]);
  return (
    <>
      {children}
      <Toaster theme={resolvedMode} richColors closeButton />
    </>
  );
}

// The desktop app on macOS marks <html>, and the shell's header becomes the title bar with the
// traffic lights at its start; this shows a story as it would stand there.
function Shell({
  desktop,
  children,
}: {
  desktop: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    const root = document.documentElement;
    if (desktop) root.dataset.titleBar = "hidden-inset";
    else delete root.dataset.titleBar;
  }, [desktop]);
  return children;
}

const preview: Preview = {
  globalTypes: {
    shell: {
      description: "Browser, or the macOS desktop app's title bar",
      toolbar: {
        title: "Shell",
        icon: "browser",
        items: [
          { value: "browser", title: "Browser" },
          { value: "desktop", title: "Desktop (macOS)" },
        ],
        dynamicTitle: true,
      },
    },
    mode: {
      description: "Light or dark theme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { mode: "light", shell: "browser" },
  decorators: [
    (Story, context) => (
      <ThemeProvider storageKey="builder-storybook-theme" defaultMode="light">
        <Mode mode={context.globals["mode"] === "dark" ? "dark" : "light"}>
          <Shell desktop={context.globals["shell"] === "desktop"}>
            <Story />
          </Shell>
        </Mode>
      </ThemeProvider>
    ),
  ],
  parameters: {
    layout: "padded",
    controls: { expanded: true },
  },
};

export default preview;
