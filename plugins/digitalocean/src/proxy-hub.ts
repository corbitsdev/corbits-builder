import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type } from "arktype";
import {
  ServerKeyRefusalCode,
  type ServerKeyBind,
  type ServerKeyState,
} from "@corbits-builder/schemas/settings";
import { WorkflowHttpError } from "./http-json.ts";
import { BuilderUnavailable, type RunHub } from "./run-hub.ts";
import { SERVER, ServerNote, Team } from "./target.ts";

const KEY_CALL_MS = 30_000;
// The proxy's sign-in to a server that is still starting may take up to 20 s to give up.
const BIND_CALL_MS = 45_000;

const RESOURCE_UNAVAILABLE = "not offered through the credential proxy";

const Answer = type({ "publicKey?": "string > 0" });
const Refusal = type({ "code?": "string", "error?": "string" });
const Held = type({
  "+": "reject",
  publicKey: "string > 0",
  label: "string > 0",
  state: "'issued' | 'bound'",
  "address?": "string > 0",
});

/**
 * The credential's fetch for DigitalOcean's API through the proxy. The proxy answers 404 no_grant
 * when it holds no grant for the call, which is Builder failing and not DigitalOcean saying a
 * droplet is gone; without this, a destroy would read it as already deleted and clear the record
 * of a server that still bills. DigitalOcean's own 404 never carries that body.
 */
export function proxyFetch(origin: string) {
  return async (path: string, init: RequestInit): Promise<Response> => {
    const response = await fetch(`${origin.replace(/\/$/, "")}${path}`, init);
    if (response.status !== 404) return response;
    let json: unknown;
    try {
      json = JSON.parse(await response.clone().text());
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return response;
    }
    const refusal = Refusal(json);
    if (!(refusal instanceof type.errors) && refusal.error === "no_grant")
      throw new BuilderUnavailable({
        cause: new WorkflowHttpError(404, "unspecified", "no_grant"),
      });
    return response;
  };
}

export type ProxyHubOptions = {
  // The credential's address in the sandbox's proxy, such as http://127.0.0.1:<port>/<token>/<name>.
  serverUrl: string;
  // Where the run writes project values. Reads see what it holds over `assigned`.
  valuesFile: string;
  // What the key the proxy issued is known by between calls of one project.
  keyFile: string;
  // The project values the assignment gave, as the run read them.
  assigned: Readonly<Record<string, unknown>>;
  // A new server's name, once no call has named one.
  newLabel(): string;
};

// The note the server was recorded in before the stage and label fields: the proxy saved the
// droplet's id and name, with the address once it was bound.
const LegacyNote = type({
  id: "string > 0 | number",
  name: "string > 0",
  "team?": "unknown",
  "key?": "unknown",
  "address?": "string > 0",
});

// What the hub reads of a note: how far the server got, its name there, and its address once bound.
type Noted = {
  stage?: "creating" | "bound";
  label?: string;
  address?: string;
};

/**
 * The recorded note of the server in the current shape. A legacy `{ id, name, address? }` record
 * becomes the note it stands for, so a server made before the stage and label fields is still
 * looked for. A record that is neither shape is refused: reading it as no server would clear it
 * while the server may still bill.
 */
function noteOf(value: unknown): Noted | undefined {
  if (value === undefined || value === null) return undefined;
  const note = ServerNote(value);
  if (!(note instanceof type.errors)) return note;
  const legacy = LegacyNote(value);
  if (legacy instanceof type.errors)
    throw new BuilderUnavailable({
      cause: new Error("the server note is not one this plugin can read"),
    });
  return legacy.address === undefined
    ? { stage: "creating", label: legacy.name }
    : { stage: "bound", label: legacy.name, address: legacy.address };
}

/**
 * The server note as provision.ts reads it. A legacy record keeps its id and team, so removal and
 * status still check the droplet by id and team instead of by name alone, which a rename defeats.
 * A bound note needs a team, so a legacy record without a usable one stays "creating".
 */
function currentNote(value: unknown): unknown {
  if (!(ServerNote(value) instanceof type.errors)) return value;
  const legacy = LegacyNote(value);
  if (legacy instanceof type.errors) return value;
  const team = Team(legacy.team);
  const kept = team instanceof type.errors ? undefined : team;
  const base = { id: String(legacy.id), label: legacy.name };
  if (legacy.address !== undefined && kept !== undefined)
    return { ...base, stage: "bound", address: legacy.address, team: kept };
  return { ...base, stage: "creating", attempts: 0, team: kept };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function writeJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * What the provisioning sequence needs of Builder, given by the sandbox: project values through
 * the assignment and out/values.json, and the server key through the credential proxy's /key,
 * /bind and DELETE routes. The proxy proves the key on the server but does not pin the host key,
 * so the fingerprint of the key a server was made with goes unchecked there.
 */
export function proxyHub(options: ProxyHubOptions): RunHub {
  const stored = async () => {
    const written = await readJson(options.valuesFile);
    return { ...options.assigned, ...(isRecord(written) ? written : {}) };
  };

  const held = async () => {
    const value = await readJson(options.keyFile);
    if (value === undefined) return undefined;
    const checked = Held(value);
    if (checked instanceof type.errors) throw new BuilderUnavailable();
    return checked;
  };

  // What the note of the server says of the key when the key file is gone. The proxy never gives
  // the public half again, so it is empty here; no path after a bound or issued state reads it.
  // A bound server is "lost": its key works at the proxy but this run cannot show it.
  const recorded = async (): Promise<ServerKeyState | undefined> => {
    const note = noteOf((await stored())[SERVER]);
    if (note?.stage === undefined || note.label === undefined) return undefined;
    return note.stage === "bound"
      ? {
          publicKey: "",
          label: note.label,
          state: "lost",
          address: note.address,
        }
      : { publicKey: "", label: note.label, state: "issued" };
  };

  const call = async (
    method: "POST" | "DELETE",
    path: string,
    timeoutMs: number,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> => {
    let response: Response;
    try {
      response = await fetch(`${options.serverUrl}${path}`, {
        method,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        ...(body === undefined
          ? {}
          : {
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
    } catch (error) {
      throw new BuilderUnavailable({
        cause: new WorkflowHttpError(
          undefined,
          "unreachable",
          undefined,
          [],
          undefined,
          {
            cause: error,
          },
        ),
      });
    }
    const text = await response.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    return { status: response.status, json };
  };

  // A refusal the sequence knows how to act on, else the call counts as Builder failing: a 4xx
  // stops the sequence, anything else is tried again.
  const refusalOf = (status: number, json: unknown) => {
    const body = Refusal(json);
    const code =
      body instanceof type.errors ? undefined : (body.code ?? body.error);
    const known = ServerKeyRefusalCode(code);
    if (!(known instanceof type.errors)) return { refused: known };
    throw new BuilderUnavailable({
      cause: new WorkflowHttpError(status, "unspecified", code),
    });
  };

  const unavailable = async (): Promise<never> => {
    throw new BuilderUnavailable({ cause: new Error(RESOURCE_UNAVAILABLE) });
  };

  return {
    projectId: unavailable,
    source: unavailable,
    build: unavailable,
    saveFolder: unavailable,

    async values(names) {
      const all = await stored();
      return Object.fromEntries(
        names.map((name) => [
          name,
          name === SERVER
            ? (currentNote(all[name]) ?? null)
            : (all[name] ?? null),
        ]),
      );
    },

    async record(values) {
      const written = await readJson(options.valuesFile);
      await writeJson(options.valuesFile, {
        ...(isRecord(written) ? written : {}),
        ...values,
      });
    },

    async serverKey() {
      const already = await held();
      if (already?.state === "bound") return already;
      // The proxy's /key answers with a fresh issued key even when a server is already bound, so a
      // missing or stale issued key file on republish must not win over the bound record: the
      // sequence would take the bound server for an unbound one and delete it.
      const noted = await recorded();
      if (noted?.state === "lost") return noted;
      if (already !== undefined) return already;
      const { status, json } = await call("POST", "/key", KEY_CALL_MS);
      const answer = Answer(json);
      if (status !== 200 || answer instanceof type.errors || !answer.publicKey)
        return refusalOf(status, json);
      // A server a lost call left behind keeps the name it was made under, so it is still found.
      const label =
        noteOf((await stored())[SERVER])?.label ?? options.newLabel();
      const made = { publicKey: answer.publicKey, label, state: "issued" };
      await writeJson(options.keyFile, made);
      return Held.assert(made);
    },

    // Without the key file, the note still says a server was made, so a take-down looks for it
    // instead of clearing the record while it bills.
    async heldServerKey() {
      return (await held()) ?? (await recorded());
    },

    async bindServerKey(_name, server: ServerKeyBind) {
      const key = await held();
      if (key === undefined) return { refused: "server_key_not_issued" };
      // The proxy takes the address alone; its sign-in does not pin the host key.
      const { status, json } = await call("POST", "/bind", BIND_CALL_MS, {
        host: server.host,
        ...(server.port === undefined ? {} : { port: server.port }),
      });
      if (status !== 200) return refusalOf(status, json);
      const bound: ServerKeyState = {
        ...key,
        state: "bound",
        address: server.host,
      };
      await writeJson(options.keyFile, bound);
      return bound;
    },

    async revokeServerKey() {
      const key = await held();
      const { status } = await call("DELETE", "", KEY_CALL_MS);
      // The proxy answers 200 to every DELETE it accepts, even for a key it never issued. A 404 is
      // its no_grant or no_route refusal, so it must not read as the server being gone.
      if (status !== 200)
        throw new BuilderUnavailable({
          cause: new WorkflowHttpError(status, "unspecified"),
        });
      await rm(options.keyFile, { force: true });
      return { revoked: key !== undefined };
    },
  };
}
