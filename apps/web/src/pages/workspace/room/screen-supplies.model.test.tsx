import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ShownDocument } from "@corbits-builder/plugin-ui/screen";
import type { RoomSnapshot } from "../pane/load-room.ts";
import type { HostSupplies } from "../screens/screen-question.tsx";
import { useScreenSupplies } from "./screen-supplies.model.ts";

const EMPTY_SNAPSHOT: RoomSnapshot = {
  conversation: {
    events: [],
    turns: [],
    runId: null,
    questions: [],
  },
  artifacts: [],
  plan: {
    steps: [],
    updatedAt: null,
    screens: [],
    asked: [],
  },
  documents: {},
};

const DOC_V1: ShownDocument = {
  artifactId: "art-pkg-1",
  kind: "approval_package",
  title: "Approval Package",
  version: 1,
};

const DOC_V2: ShownDocument = {
  ...DOC_V1,
  version: 2,
};

describe("useScreenSupplies loader stability", () => {
  test("keeps packageZip, read, and files referentially stable across fresh shownDocuments arrays and isolates by projectId", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const captured: HostSupplies["documents"][] = [];

    function Probe() {
      const [step, setStep] = useState(0);
      const projectId = step < 2 ? "proj-a" : "proj-b";
      // Fresh array and callback identities on every render, matching room re-renders.
      const shownDocuments: readonly ShownDocument[] =
        step === 0 ? [DOC_V1] : [DOC_V2];
      const { supplies } = useScreenSupplies({
        projectId,
        archived: false,
        runTenantId: undefined,
        snapshot: EMPTY_SNAPSHOT,
        screenQuestion: undefined,
        questions: [],
        shownDocuments,
        openDocument: () => {},
        drafted: step % 2 === 1,
        reload: () => {},
      });
      captured.push(supplies.documents);
      if (step < 2) setStep(step + 1);
      return <div>{step}</div>;
    }

    renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    );

    expect(captured).toHaveLength(3);
    const [first, second, third] = captured;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(third).toBeDefined();
    if (!first || !second || !third) return;

    // Same projectId with fresh shownDocuments array & callbacks: loaders stay identical.
    expect(second.list).not.toBe(first.list);
    expect(second.packageZip).toBe(first.packageZip);
    expect(second.read).toBe(first.read);
    expect(second.files).toBe(first.files);

    // Switching projectId produces fresh loaders so WeakMap caches never bleed across projects.
    expect(third.packageZip).not.toBe(first.packageZip);
    expect(third.read).not.toBe(first.read);
    expect(third.files).not.toBe(first.files);
  });
});
