import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { preferencesQuery } from "../queries/preferences.ts";
import { useProjectMenu } from "./project-menu.model.ts";

const registry = [
  {
    id: "export_trace",
    label: "Export trace",
    group: "conversation" as const,
    options: [
      { id: "no", label: "Hidden" },
      { id: "yes", label: "Shown" },
    ],
    default: "no",
  },
];

/** Whether the menu offers the trace export. */
function Offers() {
  const { view } = useProjectMenu({
    project: {
      id: "prj_bakery",
      title: "Bakery orders",
      archivedAt: null,
      shippedAt: null,
    },
    onChanged: () => {},
    onError: () => {},
  });
  return String(view.onExportTrace !== null);
}

function offered(saved: Record<string, string> | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(preferencesQuery.queryKey, {
    registry,
    saved: { value: saved, version: 1 },
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Offers />
    </QueryClientProvider>,
  );
}

test("the menu offers the trace export only once the person turns it on in Settings", () => {
  expect(offered(null)).toBe("false");
  expect(offered({ export_trace: "no" })).toBe("false");
  expect(offered({ export_trace: "yes" })).toBe("true");
});
