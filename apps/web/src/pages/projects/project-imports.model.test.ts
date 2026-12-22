import { afterEach, beforeEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useProjectImports } from "./project-imports.model.ts";

// The page asks the browser's window whether it has a folder dialog.
beforeEach(() => {
  Object.defineProperty(globalThis, "window", {
    value: {},
    configurable: true,
  });
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

test("the page is busy while a chosen export is read", async () => {
  const activity: string[] = [];
  const idle = Promise.withResolvers<void>();
  let imports: ReturnType<typeof useProjectImports> | undefined;
  function Probe() {
    imports = useProjectImports({
      profile: undefined,
      setActivity: (next) => {
        activity.push(next);
        if (next === "idle") idle.resolve();
      },
      onChanged: () => {},
      onOpen: () => {},
      onAttach: () => {},
    });
    return null;
  }
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(Probe),
    ),
  );

  imports?.onImportFile(new File(["not a project"], "notes.json"));
  expect(activity).toEqual(["importing"]);
  await idle.promise;
  expect(activity).toEqual(["importing", "idle"]);
});
