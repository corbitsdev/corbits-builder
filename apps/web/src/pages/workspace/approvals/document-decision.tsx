import { wording } from "../../../config.ts";
import {
  ScreenSettledLine,
  SettledFrame,
} from "@corbits-builder/plugin-ui/screen-card";
import type { DocumentApproval } from "../collaboration.ts";

export function DocumentDecision({ approval }: { approval: DocumentApproval }) {
  const line = wording.approval.approved(
    approval.title ?? wording.approval.settledUnnamed,
  );
  return (
    <SettledFrame title={line} untitled ended="answered">
      <ScreenSettledLine>{line}</ScreenSettledLine>
    </SettledFrame>
  );
}
