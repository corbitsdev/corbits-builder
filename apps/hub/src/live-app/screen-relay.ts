// Relays a browser's VNC client to a preview VM's Screen Sharing through `tart exec -i`, so no
// network path to the guest is needed. The relay signs in to the guest itself (Apple's ARD
// security type) and offers the browser no security at all, so the guest login never leaves the hub.
import { createCipheriv, createDiffieHellman, createHash } from "node:crypto";
import { getLogger } from "@intx/log";
import { requestErrorMetadata } from "../request-error.ts";

const log = getLogger(["corbits-builder", "hub", "live-app"]);
const ARD_SECURITY = 30;
const CREDENTIAL_FIELD = 64;
const NO_SECURITY = 1;
const RFB_VERSION = new TextEncoder().encode("RFB 003.008\n");
const SCREEN_SHARING_PORT = "5900";
const SECURITY_OK = new Uint8Array(4);
const VERSION_BYTES = 12;

export type ScreenLogin = { user: string; password: string };
export type Bytes = Uint8Array<ArrayBuffer>;

type ByteQueue = ReturnType<typeof createByteQueue>;

// Bytes as they arrive, read a counted run at a time during the handshake and then forwarded as is.
function createByteQueue() {
  let buffered = new Uint8Array(0);
  let wake: (() => void) | undefined;
  let sink: ((chunk: Bytes) => void) | undefined;
  let ended = false;
  return {
    push(chunk: Bytes) {
      if (sink) return sink(chunk);
      const joined = new Uint8Array(buffered.length + chunk.length);
      joined.set(buffered);
      joined.set(chunk, buffered.length);
      buffered = joined;
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    async read(count: number) {
      while (buffered.length < count) {
        if (ended) throw new Error("screen_closed");
        await new Promise<void>((resolve) => (wake = resolve));
        wake = undefined;
      }
      const bytes = buffered.slice(0, count);
      buffered = buffered.slice(count);
      return bytes;
    },
    forward(to: (chunk: Bytes) => void) {
      if (buffered.length > 0) to(buffered);
      buffered = new Uint8Array(0);
      sink = to;
    },
  };
}

const readUint16 = async (queue: ByteQueue) => {
  const bytes = await queue.read(2);
  return (bytes[0]! << 8) | bytes[1]!;
};

// A big-endian number left-padded to the key length ARD expects.
function padded(bytes: Uint8Array, length: number) {
  const out = new Uint8Array(length);
  out.set(bytes.slice(-length), Math.max(0, length - bytes.length));
  return out;
}

function credentialBlock({ user, password }: ScreenLogin) {
  const block = crypto.getRandomValues(new Uint8Array(CREDENTIAL_FIELD * 2));
  const fields = [user, password];
  for (const [index, text] of fields.entries()) {
    const bytes = new TextEncoder().encode(text).slice(0, CREDENTIAL_FIELD - 1);
    block.set(bytes, index * CREDENTIAL_FIELD);
    block[index * CREDENTIAL_FIELD + bytes.length] = 0;
  }
  return block;
}

async function signInToGuest(
  guest: ByteQueue,
  write: (bytes: Uint8Array) => void,
  login: ScreenLogin,
) {
  await guest.read(VERSION_BYTES);
  write(RFB_VERSION);
  const types = await guest.read((await guest.read(1))[0]!);
  if (!types.includes(ARD_SECURITY)) throw new Error("screen_ard_unsupported");
  write(new Uint8Array([ARD_SECURITY]));
  const generator = await guest.read(2);
  const keyLength = await readUint16(guest);
  const prime = await guest.read(keyLength);
  const guestKey = await guest.read(keyLength);
  const exchange = createDiffieHellman(prime, generator);
  const ownKey = padded(exchange.generateKeys(), keyLength);
  const shared = padded(exchange.computeSecret(guestKey), keyLength);
  const cipher = createCipheriv(
    "aes-128-ecb",
    createHash("md5").update(shared).digest(),
    null,
  );
  cipher.setAutoPadding(false);
  const sealed = Buffer.concat([
    cipher.update(credentialBlock(login)),
    cipher.final(),
  ]);
  write(Buffer.concat([sealed, ownKey]));
  const result = await guest.read(4);
  if (result.some((byte) => byte !== 0))
    throw new Error("screen_sign_in_refused");
}

async function greetBrowser(browser: ByteQueue, send: (bytes: Bytes) => void) {
  send(RFB_VERSION);
  await browser.read(VERSION_BYTES);
  send(new Uint8Array([1, NO_SECURITY]));
  await browser.read(1);
  send(SECURITY_OK);
}

/** One browser's connection to a VM's screen: feed it the browser's bytes; it sends the guest's. */
export function relayScreen(
  vm: string,
  login: ScreenLogin,
  send: (bytes: Bytes) => void,
  closed: () => void,
) {
  const child = Bun.spawn(
    ["tart", "exec", "-i", vm, "nc", "127.0.0.1", SCREEN_SHARING_PORT],
    { stdin: "pipe", stdout: "pipe", stderr: "ignore" },
  );
  const guest = createByteQueue();
  const browser = createByteQueue();
  const write = (bytes: Uint8Array) => {
    child.stdin.write(bytes);
    void child.stdin.flush();
  };
  async function pump() {
    for await (const chunk of child.stdout) guest.push(chunk);
    guest.end();
    closed();
  }
  async function connect() {
    try {
      await signInToGuest(guest, write, login);
      await greetBrowser(browser, send);
      guest.forward(send);
      browser.forward(write);
    } catch (error) {
      log.warn("Connecting to the preview VM's screen failed for {vm}", {
        vm,
        ...requestErrorMetadata(error),
      });
      child.kill();
    }
  }
  void pump();
  void connect();
  return {
    receive: (bytes: Bytes) => browser.push(bytes),
    close() {
      browser.end();
      child.kill();
    },
  };
}
