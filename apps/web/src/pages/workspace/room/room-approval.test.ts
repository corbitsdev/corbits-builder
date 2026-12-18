import { describe, expect, mock, test } from "bun:test";
import { settleApproval } from "./room.model.ts";

function run(
  approve: () => Promise<unknown>,
  refresh: () => Promise<void> = async () => {},
) {
  const reload = mock(refresh);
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

  test("reports the original refusal even when reload fails", async () => {
    const refusal = new Error("409 stale document version");
    const { settled, reload, onFailed, onApproved } = run(
      () => Promise.reject(refusal),
      () => Promise.reject(new Error("Offline")),
    );
    await settled;
    expect(onFailed).toHaveBeenCalledWith(refusal);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onApproved).not.toHaveBeenCalled();
  });

  test("reloads once and finishes when the approval goes through", async () => {
    const { settled, reload, onApproved, onFailed } = run(async () => {});
    await settled;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onApproved).toHaveBeenCalledTimes(1);
    expect(onFailed).not.toHaveBeenCalled();
  });

  test("reports the failure when reload throws after approval", async () => {
    const offline = new Error("Offline");
    const { settled, reload, onApproved, onFailed } = run(
      async () => {},
      () => Promise.reject(offline),
    );
    await settled;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith(offline);
    expect(onApproved).not.toHaveBeenCalled();
  });
});
