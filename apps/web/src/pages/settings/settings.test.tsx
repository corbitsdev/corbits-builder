import { afterEach, beforeEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ThemeProvider } from "@corbits/react-ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { preferencesQuery } from "../../queries/preferences.ts";
import { queryClient } from "../../queries/client.ts";
import { Settings } from "./settings.tsx";
import type { SettingsProps } from "./settings.model.ts";

beforeEach(() => {
  queryClient.setQueryData(preferencesQuery.queryKey, {
    registry: [
      {
        id: "export_trace",
        label: "Trace export",
        group: "diagnostics",
        options: [
          { id: "no", label: "Hidden" },
          { id: "yes", label: "Shown" },
        ],
        default: "no",
      },
    ],
    saved: { value: {}, version: 1 },
  });
});

afterEach(() => {
  queryClient.removeQueries({ queryKey: preferencesQuery.queryKey });
});

function render(props: Omit<SettingsProps, "onChanged">) {
  return renderToStaticMarkup(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <Settings onChanged={() => {}} {...props} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

test("a link to the trace export preference opens Account with its row highlighted", () => {
  const html = render({ projects: [], focusPreference: "export_trace" });
  expect(html).toMatch(
    /id="preference-row-export_trace"[^>]*data-highlighted=""/,
  );
});
