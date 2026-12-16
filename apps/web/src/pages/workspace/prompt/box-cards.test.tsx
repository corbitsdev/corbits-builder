import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalCard } from "./box-cards.tsx";

describe("ApprovalCard", () => {
  test("renders Markdown bullets and bold emphasis inside approval-summary when document is not open", () => {
    const html = renderToStaticMarkup(
      <ApprovalCard
        approval={{
          artifactId: "artifact-plan",
          kind: "build_plan",
          title: "Build plan",
          version: 1,
          gated: true,
          summary:
            "- **Stack**: Bun server with SQLite.\n- **First slice**: Live order board with pickup status.",
        }}
        approving={false}
        onApprove={() => {}}
        onOpen={() => {}}
      />,
    );

    expect(html).toContain('data-slot="approval-summary"');
    expect(html).toContain('data-slot="prose"');
    expect(html).toContain("<ul>");
    expect(html).toContain("<strong>Stack</strong>");
    expect(html).toContain("<strong>First slice</strong>");
  });

  test("omits approval-summary while the document is already open", () => {
    const html = renderToStaticMarkup(
      <ApprovalCard
        approval={{
          artifactId: "artifact-plan",
          kind: "build_plan",
          title: "Build plan",
          version: 1,
          gated: true,
          summary: "- **Stack**: Bun server with SQLite.",
        }}
        approving={false}
        onApprove={() => {}}
      />,
    );

    expect(html).not.toContain('data-slot="approval-summary"');
  });
});
