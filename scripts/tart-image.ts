// Builds the local Tart image macOS sidecars start from: a clone of an Xcode base image that holds
// Bun and a copy of this checkout, with its packages installed, at SIDECAR_TART_REPO_PATH.
// Usage: bun scripts/tart-image.ts [base image] [image name] [guest checkout path]
// The checkout's packages must already be installed on this Mac (bun install), since the guest
// is the same operating system and architecture and runs them as they are.
import { dirname, resolve } from "node:path";
import { type } from "arktype";

const Listed = type("string.json.parse").to(
  type({ Name: "string", State: "string" }).array(),
);
const ROOT = resolve(import.meta.dir, "..");
const [
  BASE = "ghcr.io/cirruslabs/macos-sonoma-xcode:latest",
  IMAGE = "corbits-sidecar-macos",
  GUEST_ROOT = "/Users/admin/builder",
] = process.argv.slice(2);
const GUEST_BUN = "/Users/admin/.bun/bin/bun";
const SHARED = "/Volumes/My Shared Files";
const BOOT_POLL_MS = 2000;
const BOOT_TRIES = 90;

function tart(...args: string[]) {
  const ran = Bun.spawnSync(["tart", ...args], { stderr: "inherit" });
  return { ok: ran.exitCode === 0, out: ran.stdout.toString() };
}

function guest(script: string) {
  console.log(`guest$ ${script}`);
  const ran = tart("exec", IMAGE, "/bin/sh", "-c", script);
  process.stdout.write(ran.out);
  if (!ran.ok) throw new Error(`guest command failed: ${script}`);
}

async function waitForGuest() {
  for (let tries = 0; tries < BOOT_TRIES; tries += 1) {
    if (tart("exec", IMAGE, "true").ok) return;
    await Bun.sleep(BOOT_POLL_MS);
  }
  throw new Error(`${IMAGE} did not answer tart exec`);
}

async function waitForStop() {
  for (let tries = 0; tries < BOOT_TRIES; tries += 1) {
    const vms = Listed.assert(tart("list", "--format", "json").out);
    if (vms.find((vm) => vm.Name === IMAGE)?.State === "stopped") return;
    await Bun.sleep(BOOT_POLL_MS);
  }
  throw new Error(`${IMAGE} did not stop`);
}

if (!tart("get", IMAGE).ok && !tart("clone", BASE, IMAGE).ok)
  throw new Error(`could not clone ${BASE} into ${IMAGE}`);
const run = Bun.spawn(
  [
    "tart",
    "run",
    "--no-graphics",
    `--dir=repo:${ROOT}`,
    `--dir=bun:${dirname(process.execPath)}`,
    IMAGE,
  ],
  { stdout: "inherit", stderr: "inherit" },
);
await waitForGuest();
guest(`mkdir -p ${dirname(GUEST_BUN)} && cp "${SHARED}/bun/bun" ${GUEST_BUN}`);
// Commands read the shared folder through a cache that can be stale, so the copy is the guest's own.
guest(
  `mkdir -p ${GUEST_ROOT} && rsync -a --delete --exclude .git "${SHARED}/repo/" ${GUEST_ROOT}/`,
);
guest(`${GUEST_BUN} --version && xcodebuild -version`);
guest(`xcrun simctl list devices available | grep 'iPhone 16 ('`);
// A sidecar's data lives only in the VM each allocation clones, never in the image.
guest("rm -rf /Users/admin/sidecar-data");
// tart stop can drop recent writes; a shutdown from inside keeps them.
tart("exec", IMAGE, "/bin/sh", "-c", "sync; sudo /sbin/shutdown -h now");
await waitForStop();
await run.exited;
console.log(
  `${IMAGE} is ready: set SIDECAR_TART_IMAGE=${IMAGE} and SIDECAR_TART_REPO_PATH=${GUEST_ROOT}.`,
);
