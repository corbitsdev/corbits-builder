// Mediated use of a credential: a tool gets a fetch pinned to the credential's origin or an exec
// pinned to its host, and the secret stays in this module's closure. This keeps the secret off the
// tool's API and in one place; it is not containment against hostile tool code, which can read the
// headers its own fetch sends. That would need process isolation.
import {
  SshCredentialError,
  type HttpCredential,
  type SshCredential,
} from "@corbits-builder/plugin/tools";
import type { CredentialMaterial } from "./types.ts";
import {
  checkedAddress,
  quoteCommand,
  runSshCommand,
  sshAddressOf,
  type SshLookup,
} from "./ssh.ts";

export {
  isDeniedSshAddress,
  readSshHostKey,
  sshAddressOf,
  sshOrigin,
  type SshAddress,
  type SshLookup,
  type SshReachOptions,
} from "./ssh.ts";

/**
 * A fetch pinned to the material's origin. A request to any other origin is refused before it is
 * sent, and redirects are never followed (`redirect: "manual"`, whatever the caller asked): the
 * origin check covers only the URL the caller named, so following a 3xx could carry the secret to
 * another host. A caller re-issues a same-origin redirect target through the fetch itself.
 */
export function mediateHttp(
  material: Extract<CredentialMaterial, { kind: "http" | "http-header" }>,
): HttpCredential {
  const pinned = new URL(material.origin).origin;
  const header =
    material.kind === "http"
      ? { name: "authorization", value: `Bearer ${material.token}` }
      : {
          name: material.header,
          value:
            material.prefix === undefined
              ? material.value
              : `${material.prefix} ${material.value}`,
        };
  return {
    kind: "http",
    fetch(input, init) {
      // A relative path resolves against the pinned origin, so a tool can call `/zones`.
      const target = typeof input === "string" ? new URL(input, pinned) : input;
      if (target.origin !== pinned)
        return Promise.reject(
          new Error(
            `The credential is pinned to ${pinned}; refusing a request to ${target.origin}`,
          ),
        );
      const headers = new Headers(init?.headers);
      try {
        headers.set(header.name, header.value);
      } catch {
        // The Headers diagnostic quotes the value it refused.
        return Promise.reject(new Error("The credential's header is invalid"));
      }
      return fetch(target, { ...init, headers, redirect: "manual" });
    },
  };
}

// Bounds for a command whose caller named none. Output past the cap is dropped: a tool reads a
// command's report, not a transfer.
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
// What OpenSSH's own client exits with when the remote command was ended by a signal, which leaves
// no exit status to report.
const SIGNALLED = 255;

/**
 * An exec on the material's host only, checked against its pinned host key. Each command opens its
 * own connection and closes it, so nothing is held between calls.
 */
export function mediateSsh(
  material: Extract<CredentialMaterial, { kind: "ssh" }>,
  options: { allowPrivateAddresses: boolean; lookup?: SshLookup },
): SshCredential {
  const pinned = sshAddressOf(material.address);
  return {
    kind: "ssh",
    address: pinned,
    async exec(argv, execOptions) {
      const command = quoteCommand(argv);
      const address = await checkedAddress(pinned, options);
      if (execOptions?.signal?.aborted === true)
        throw new SshCredentialError("cancelled");
      const stdin = execOptions?.stdin;
      const result = await runSshCommand(
        address,
        pinned.port,
        material,
        command,
        {
          timeoutMs: execOptions?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxOutputBytes: MAX_OUTPUT_BYTES,
          ...(stdin === undefined
            ? {}
            : {
                stdin:
                  typeof stdin === "string"
                    ? new TextEncoder().encode(stdin)
                    : stdin,
              }),
          ...(execOptions?.signal === undefined
            ? {}
            : { signal: execOptions.signal }),
        },
      );
      return {
        code: result.code ?? SIGNALLED,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    },
  };
}
