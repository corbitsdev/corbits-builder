import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InBox, type BoxPorts } from "./box-ports.tsx";
import { ApprovalCard } from "./box-cards.tsx";

const approval = {
  artifactId: "artifact-plan",
  kind: "build_plan",
  title: "Build plan",
  version: 1,
  gated: true,
};

function portsWith(row: Pick<BoxPorts, "hasRow" | "toRow">): BoxPorts {
  return {
    setActionsAt: () => {},
    ...row,
    placeholder: undefined,
    setPlaceholder: () => {},
    offer: undefined,
    setOffer: () => {},
    ask: undefined,
    setAsk: () => {},
    tokens: undefined,
    setTokens: () => {},
    comments: undefined,
    setComments: () => {},
    screenSend: undefined,
    setScreenSend: () => {},
  };
}

function cardHtml(ports: BoxPorts): string {
  return renderToStaticMarkup(
    <InBox ports={ports} as="card">
      <ApprovalCard
        approval={approval}
        approving={false}
        onApprove={() => {}}
      />
    </InBox>,
  );
}

describe("an approval card in the box", () => {
  test("draws its button inline when the typing row is not there", () => {
    const html = cardHtml(portsWith({ hasRow: false, toRow: () => null }));
    expect(html).toContain("<button");
  });

  test("hands its button to the typing row when it is there", () => {
    const html = cardHtml(portsWith({ hasRow: true, toRow: () => null }));
    expect(html).not.toContain("<button");
  });
});
