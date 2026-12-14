import type { CredentialCipher } from "./types.ts";

// Sealed values read `enc:aead:<key id>:<base64(iv ‖ ciphertext ‖ tag)>`. The key id is the first four
// bytes of the key's SHA-256, so a value sealed under another key fails with a clear message rather
// than as a bare authentication failure.
const PREFIX = "enc:aead:";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function keyFromHex(key: string): Uint8Array<ArrayBuffer> {
  if (!/^[0-9a-fA-F]+$/.test(key) || key.length !== KEY_BYTES * 2)
    throw new Error(
      `The credential key must be ${String(KEY_BYTES * 2)} hex characters (AES-256)`,
    );
  const bytes = new Uint8Array(KEY_BYTES);
  for (let index = 0; index < KEY_BYTES; index++)
    bytes[index] = Number.parseInt(key.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

/** A cipher keyed by `CREDENTIAL_ENCRYPTION_KEY` (hex). */
export function createEnvKeyCipher(key: string): CredentialCipher {
  // Parsed here so a misconfigured key fails at boot, not at the first credential.
  const raw = keyFromHex(key);
  const imported = crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const keyId = (async () =>
    hex(
      new Uint8Array(await crypto.subtle.digest("SHA-256", raw)).slice(0, 4),
    ))();

  return {
    async encrypt(plaintext, aad) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const sealed = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: utf8.encode(aad) },
          await imported,
          utf8.encode(plaintext),
        ),
      );
      const blob = new Uint8Array(IV_BYTES + sealed.length);
      blob.set(iv, 0);
      blob.set(sealed, IV_BYTES);
      return `${PREFIX}${await keyId}:${Buffer.from(blob).toString("base64")}`;
    },
    async decrypt(sealed, aad) {
      // Strict: a value that is not sealed is never handed back as plaintext, because that would
      // hide a write path that forgot to seal.
      if (!sealed.startsWith(PREFIX))
        throw new Error("The value is not a sealed credential");
      const rest = sealed.slice(PREFIX.length);
      const separator = rest.indexOf(":");
      if (separator === -1)
        throw new Error("The sealed credential is malformed");
      if (rest.slice(0, separator) !== (await keyId))
        throw new Error("The credential was sealed under another key");
      const blob = new Uint8Array(
        Buffer.from(rest.slice(separator + 1), "base64"),
      );
      if (blob.length < IV_BYTES + TAG_BYTES)
        throw new Error("The sealed credential is malformed");
      const plaintext = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: blob.slice(0, IV_BYTES),
          additionalData: utf8.encode(aad),
        },
        await imported,
        blob.slice(IV_BYTES),
      );
      return fromUtf8.decode(plaintext);
    },
  };
}
