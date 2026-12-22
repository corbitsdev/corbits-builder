import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ShownDocument } from "@corbits-builder/plugin-ui/screen";
import type {
  ConversationQuestion,
  ScreenQuestion,
} from "@corbits-builder/schemas/conversation";
import type { PlanView } from "@corbits-builder/schemas/plan";
import type { ProjectArtifact } from "../../../api/types.ts";
import type { HostSupplies } from "../screens/screen-question.tsx";
import { useScreenSupplies } from "./screen-supplies.model.ts";

const EMPTY_PLAN: PlanView = {
  steps: [],
  updatedAt: null,
  screens: [],
  asked: [],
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

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const DESIGN_OPT_1: ProjectArtifact = {
  artifactId: "opt-1",
  kind: "design_option",
  title: "Option A",
  version: 1,
  sha256: SHA_A,
  filedAt: "2026-12-17T10:00:00Z",
  files: {
    url: "https://files.test/opt-1/",
    download: "https://files.test/opt-1.zip",
  },
};

const DESIGN_OPT_2: ProjectArtifact = {
  artifactId: "opt-2",
  kind: "design_option",
  title: "Option B",
  version: 1,
  sha256: SHA_B,
  filedAt: "2026-12-17T11:00:00Z",
  files: {
    url: "https://files.test/opt-2/",
    download: "https://files.test/opt-2.zip",
  },
};

function renderSupplies(
  questions: readonly ConversationQuestion[],
  screenQuestion?: ScreenQuestion,
): Pick<HostSupplies, "design" | "designs"> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let captured: Pick<HostSupplies, "design" | "designs"> = {
    design: null,
    designs: [],
  };

  function Probe() {
    const { supplies } = useScreenSupplies({
      projectId: "proj-design",
      archived: false,
      runTenantId: undefined,
      artifacts: [DESIGN_OPT_1, DESIGN_OPT_2],
      plan: EMPTY_PLAN,
      screenQuestion,
      questions,
      shownDocuments: [],
      openDocument: () => {},
      drafted: false,
      reload: () => {},
    });
    captured = supplies;
    return <div />;
  }

  renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <Probe />
    </QueryClientProvider>,
  );
  return captured;
}

const renderSuppliesDesign = (questions: readonly ConversationQuestion[]) =>
  renderSupplies(questions).design;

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
        artifacts: [],
        plan: EMPTY_PLAN,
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

describe("useScreenSupplies reviewed design selection", () => {
  test("ignores pinned changes feedback on an earlier option when a newer option arrives", () => {
    const changesAnswer: ConversationQuestion = {
      questionId: "q-review-1",
      seq: 1,
      at: "2026-12-17T10:05:00Z",
      asked: { plugin: "designer", action: "review", input: {} },
      status: "answered",
      answer: {
        output: {
          decision: "changes",
          version: 1,
          option: "opt-1",
          message: ".shots/home.png (50%, 50%): Make the header taller",
        },
      },
    };

    const design = renderSuppliesDesign([changesAnswer]);
    expect(design?.approval).toEqual({ option: "opt-2" });
  });

  test("keeps a picked design option when no newer pick replaces it", () => {
    const pickAnswer: ConversationQuestion = {
      questionId: "q-choose-1",
      seq: 1,
      at: "2026-12-17T10:05:00Z",
      asked: { plugin: "designer", action: "choose", input: {} },
      status: "answered",
      answer: {
        output: {
          concept: "Option A",
          option: "opt-1",
          version: 1,
          comments: [],
        },
      },
    };

    const design = renderSuppliesDesign([pickAnswer]);
    expect(design?.approval).toEqual({ option: "opt-1" });
  });

  test("a review that lists its designs does not show one filed after it opened", () => {
    const review = (input: Record<string, unknown>): ScreenQuestion => ({
      questionId: "q-review-2",
      seq: 1,
      at: "2026-12-17T10:30:00Z",
      asked: { plugin: "designer", action: "review", input },
      status: "open",
    });
    const listed = review({
      designs: [{ option: "opt-1", version: 1, title: "A", formFactors: [] }],
    });
    const shown = (question: ScreenQuestion) =>
      renderSupplies([], question).designs.map(({ approval }) => approval);
    expect(shown(listed)).toEqual([{ option: "opt-1" }]);
    expect(shown(review({}))).toEqual([{ option: "opt-2" }]);
  });
});
