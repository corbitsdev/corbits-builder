import { describe, expect, mock, test } from "bun:test";
import { settleApproval } from "./room.model.ts";

function run(approve: () => Promise<unknown>) {
  const reload = mock(async () => {});
  const onApproved = mock(() => {});
  const onFailed = mock(async () => {});
  const settled = settleApproval({ approve, reload, onApproved, onFailed });
  return { settled, reload, onApproved, onFailed };
}

describe("settleApproval", () => {
  test("reloads and reports the failure when the server refuses a stale version", async () => {
    const refusal = new Error("409 stale document version");
    const { settled, reload, onApproved, onFailed } = run(async () => {
      throw refusal;
    });
    await settled;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith(refusal);
    expect(onApproved).not.toHaveBeenCalled();
  });

  test("reloads once and finishes when the approval goes through", async () => {
    const { settled, reload, onApproved, onFailed } = run(async () => {});
    await settled;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onApproved).toHaveBeenCalledTimes(1);
    expect(onFailed).not.toHaveBeenCalled();
  });
});
