import { expect, test } from "bun:test";
import {
  createInstallQueue,
  createSandboxDisposal,
} from "./workspace-lifecycle.ts";

// The record of what node_modules holds, as the starter keeps it: gone from when an install begins
// until one is done.
function installRecord() {
  let held = true;
  return {
    held: () => held,
    installs: {
      begin: async () => {
        held = false;
      },
      done: async () => {
        held = true;
      },
    },
  };
}

const succeeded = (installed: boolean) => installed;

test("an install that fails after another began leaves no record of what node_modules holds, though the other succeeds later", async () => {
  const record = installRecord();
  const install = createInstallQueue(() => record.installs);
  const slow = install(async () => {
    await Bun.sleep(50);
    return true;
  }, succeeded);
  const failing = install(async () => false, succeeded);

  await Promise.all([slow, failing]);

  expect(record.held()).toBe(false);
});

test("an install that throws lets the next one run, and only one that succeeded returns the record", async () => {
  const record = installRecord();
  const install = createInstallQueue(() => record.installs);
  const stopped = new Error("stopped");
  const thrown = install(async () => {
    throw stopped;
  }, succeeded);
  const afterThrown = install(async () => record.held(), succeeded);

  await expect(thrown).rejects.toBe(stopped);
  expect({
    heldWhileInstalling: await afterThrown,
    heldAfterFailure: record.held(),
    installed: await install(async () => true, succeeded),
    heldAfterSuccess: record.held(),
  }).toEqual({
    heldWhileInstalling: false,
    heldAfterFailure: false,
    installed: true,
    heldAfterSuccess: true,
  });
});

test("a sandbox that stopped a call mid-work is remembered once a later sandbox that stopped nothing is disposed, and when its own disposal fails", async () => {
  const sandboxes = createSandboxDisposal();
  const broken = new Error("dispose failed");
  const before = sandboxes.stoppedMidWork();

  await expect(
    sandboxes.dispose({
      interrupted: () => true,
      dispose: async () => {
        throw broken;
      },
    }),
  ).rejects.toBe(broken);
  await sandboxes.dispose({
    interrupted: () => false,
    dispose: async () => undefined,
  });

  expect({ before, after: sandboxes.stoppedMidWork() }).toEqual({
    before: false,
    after: true,
  });
});
