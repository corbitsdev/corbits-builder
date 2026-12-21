import { EventEmitter } from "node:events";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rm } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import {
  credentialProvider,
  isProvisioned,
  type CredentialAnswer,
  type CredentialDeclaration,
} from "@corbits-builder/plugin";
import {
  PUBLISH_RELEASE,
  PublishRelease,
  takeDownAgreed,
} from "@corbits-builder/publish-contract";
import { ServerAddress } from "@corbits-builder/schemas/settings";
import { type } from "arktype";
import type { Subprocess } from "bun";
import { readEnv } from "../db/environment.ts";
import { CATALOG, isDirectorPlugin, isReadyPlan } from "../plugins/catalog.ts";
import {
  pinnedHostKey,
  Refused,
  serverAddress,
  type PluginCredentials,
} from "./plugin-credentials.ts";
import { DECODED_HEADERS, HOP_HEADERS } from "./user-secrets.ts";

type Declaration = CredentialDeclaration & { name: string };
type Credentials = Pick<
  PluginCredentials,
  "resolve" | "has" | "runKey" | "bindRunKey" | "forgetRunKey"
>;
type Ssh = {
  agent: Subprocess;
  relay: Server;
  sockets: Set<Socket>;
  socket: string;
  relaySocket: string;
  entry: string;
  knownHost: string;
};
type Grant = {
  tenantId: string;
  plugin: string;
  declared: ReadonlyMap<string, Declaration>;
  home: string;
  sockets: string;
  ssh: Map<string, Ssh>;
  // Tokens an answer handed over, by credential, which this grant's later requests send instead.
  held: Map<string, string>;
  record(values: Record<string, unknown>): Promise<void>;
  values: (() => Readonly<Record<string, unknown>>) | undefined;
  modelText: (text: string) => string;
};
type HttpDeclaration = Extract<Declaration, { origin: string }>;
type Declared = (
  plugin: string,
) => Readonly<Record<string, CredentialDeclaration>>;
type Access = { note: string; close(): Promise<void> };

// The person's go-ahead to publish, as the publish plugin's confirm screen records it.
const PUBLISH_GO_AHEAD = "publish.go-ahead";
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

const BindBody = type("string.json.parse").to(ServerAddress);
const GoAhead = type({ plan: "string > 0", at: "string.date.iso" });
const JsonText = type("string.json.parse");
const RecordSchema = type("Record<string, unknown>");

const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });

const installedCredentials: Declared = (plugin) => {
  const installed = CATALOG.installed(plugin);
  return installed && isDirectorPlugin(installed)
    ? installed.builder.credentials
    : {};
};

/**
 * Whether the person's go-ahead to publish stands for plugin: they gave it for a ready-made plan
 * with a step of plugin's, and no release was recorded since, as the publish plugin's agreed check
 * reads it.
 */
function publishAgreed(
  values: Readonly<Record<string, unknown>>,
  plugin: string,
) {
  const given = GoAhead(values[PUBLISH_GO_AHEAD]);
  if (given instanceof type.errors) return false;
  const plan = CATALOG.installed(given.plan);
  const steps = plan && isReadyPlan(plan) ? plan.builder.steps : [];
  if (
    !Array.isArray(steps) ||
    !steps.some((step) => "plugin" in step && step.plugin === plugin)
  )
    return false;
  const release = PublishRelease(values[PUBLISH_RELEASE]);
  return (
    release instanceof type.errors ||
    Date.parse(release.at) < Date.parse(given.at)
  );
}

/**
 * The refusal for a request the person has not agreed to, or undefined when they have. A take-down
 * may change things too, since some providers remove with a POST; a publish may never delete.
 */
function notAgreed(
  grant: Grant,
  method: string,
  where: string,
): Response | undefined {
  if (READS.has(method)) return undefined;
  const values = grant.values?.() ?? {};
  const takeDown = takeDownAgreed(values, grant.plugin);
  if (method === "DELETE") {
    if (takeDown) return undefined;
    return answer(403, {
      error: "take_down_not_agreed",
      note: `Deleting anything at ${where} needs the person's go-ahead on publish take-down for ${grant.plugin}, covering what is published or held there now. Delete nothing; say in your reply what you would delete and why, and the coordinator asks them.`,
    });
  }
  if (takeDown || publishAgreed(values, grant.plugin)) return undefined;
  return answer(403, {
    error: "publish_not_agreed",
    note: `Changing anything at ${where} needs the person's go-ahead on publish confirm for a plan that publishes with ${grant.plugin}, or on publish take-down; a go-ahead to publish ends once that publish is recorded. Change nothing; say so in your reply, and the coordinator asks them.`,
  });
}

function valueAt(body: unknown, path: string): unknown {
  let at = body;
  for (const key of path.split(".")) {
    const record = RecordSchema(at);
    if (record instanceof type.errors) return undefined;
    at = record[key];
  }
  return at;
}

function removeAt(body: unknown, path: string) {
  const keys = path.split(".");
  const last = keys.pop();
  if (!last) return;
  const parent = keys.length === 0 ? body : valueAt(body, keys.join("."));
  const record = RecordSchema(parent);
  if (!(record instanceof type.errors)) delete record[last];
}

// A value a credential's answer records: each { from } replaced by what the answer holds there.
function filled(shape: unknown, body: unknown): unknown {
  if (typeof shape !== "object" || shape === null) return shape;
  if (Array.isArray(shape)) return shape.map((each) => filled(each, body));
  const fields = Object.entries(shape);
  const [only] = fields;
  if (
    fields.length === 1 &&
    only?.[0] === "from" &&
    typeof only[1] === "string"
  )
    return valueAt(body, only[1]) ?? null;
  return Object.fromEntries(
    fields.map(([key, each]) => [key, filled(each, body)]),
  );
}

async function closeSsh(grant: Grant, name: string) {
  const open = grant.ssh.get(name);
  if (!open) return;
  grant.ssh.delete(name);
  open.agent.kill();
  await open.agent.exited;
  for (const socket of open.sockets) socket.destroy();
  open.sockets.clear();
  await new Promise<void>((resolve) => open.relay.close(() => resolve()));
  await rm(open.socket, { force: true });
  await rm(open.relaySocket, { force: true });
  await writeSshConfig(grant.home, [...grant.ssh.values()]);
}

// Opens for writing without following a link at the file itself.
const WRITE_UNLINKED =
  constants.O_WRONLY |
  constants.O_CREAT |
  constants.O_TRUNC |
  constants.O_NOFOLLOW;

/**
 * Writes the SSH configuration into an agent's home. Sandboxed commands write that home too, so a
 * linked `.ssh`, `config` or `known_hosts` there would make the host write wherever it points.
 */
export async function writeSshConfig(
  home: string,
  relays: readonly Pick<Ssh, "entry" | "knownHost">[],
): Promise<void> {
  const folder = join(home, ".ssh");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if ((await lstat(folder)).isSymbolicLink())
    throw new Error(
      `${folder} is a link; SSH access writes only into a folder`,
    );
  for (const [name, text] of [
    ["config", `${relays.map(({ entry }) => entry).join("\n\n")}\n`],
    ["known_hosts", `${relays.map(({ knownHost }) => knownHost).join("\n")}\n`],
  ] as const) {
    const file = await open(join(folder, name), WRITE_UNLINKED, 0o600);
    try {
      await file.writeFile(text);
    } finally {
      await file.close();
    }
  }
}

// An ssh-agent holding only this key, on a socket the sandbox may reach. ssh-add reads the key from
// its standard input, so it is never written to disk.
async function startAgent(
  socket: string,
  privateKey: string,
): Promise<Subprocess> {
  const agent = Bun.spawn(["ssh-agent", "-D", "-a", socket], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  // In the foreground ssh-agent prints where it listens once its socket is bound.
  const reader = agent.stdout.getReader();
  const first = await reader.read();
  reader.releaseLock();
  if (first.done)
    throw new Error(
      `ssh-agent ended at once: ${await new Response(agent.stderr).text()}`,
    );
  const added = Bun.spawn(["ssh-add", "-q", "-"], {
    env: { SSH_AUTH_SOCK: socket, PATH: readEnv("PATH") ?? "/usr/bin:/bin" },
    stdin: new Blob([
      privateKey.endsWith("\n") ? privateKey : `${privateKey}\n`,
    ]),
    stdout: "ignore",
    stderr: "pipe",
  });
  if ((await added.exited) !== 0) {
    agent.kill();
    throw new Error(
      `ssh-add refused the key: ${(await new Response(added.stderr).text()).trim()}`,
    );
  }
  return agent;
}

// A per-target Unix domain socket that carries each connection to the server's SSH port and nowhere else.
export function relayTo(
  relaySocket: string,
  address: string,
  port: number,
): Promise<{ relay: Server; sockets: Set<Socket> }> {
  const sockets = new Set<Socket>();
  const relay = createServer((client) => {
    sockets.add(client);
    const server = connect(port, address);
    sockets.add(server);
    const end = () => {
      sockets.delete(client);
      sockets.delete(server);
      client.destroy();
      server.destroy();
    };
    client.on("error", end).on("close", end);
    server.on("error", end).on("close", end);
    client.pipe(server).pipe(client);
  });
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    if (relay instanceof EventEmitter) relay.on("error", onError);
    relay.listen(relaySocket, () => {
      if (relay instanceof EventEmitter) relay.off("error", onError);
      resolve({ relay, sockets });
    });
  });
}

// Escapes a socket path for OpenSSH ProxyCommand (both OpenSSH % tokens and POSIX single quotes).
export function sshProxyCommand(socketPath: string): string {
  const escaped = socketPath.replaceAll("%", "%%").replaceAll("'", "'\\''");
  return `nc -U '${escaped}'`;
}

export class Forwarder {
  private readonly grants = new Map<string, Grant>();
  private readonly server: ReturnType<typeof Bun.serve>;

  constructor(
    private readonly credentials: Credentials,
    private readonly declared: Declared = installedCredentials,
  ) {
    // A provider can take minutes to answer an upload or a create, so no idle limit cuts it off.
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      fetch: (request) => this.handle(request),
    });
  }

  stop() {
    void this.server.stop(true);
  }

  /**
   * The single loopback TCP port this forwarder listens on when `plugin` declares credentials, or
   * an empty list when it declares none. Callers pass this to Seatbelt's per-target outbound port
   * allowlist instead of enabling broad local binding.
   */
  portsFor(plugin: string): readonly number[] {
    if (Object.keys(this.declared(plugin)).length === 0) return [];
    const { port } = this.server;
    return port === undefined ? [] : [port];
  }

  /**
   * Access for one agent of `plugin` to the credentials that plugin declares, with the words its
   * assignment carries; undefined when the plugin declares none. home is the agent's HOME, where its
   * ssh config goes; sockets the folder its sandbox may reach unix sockets in; record saves the
   * project values a credential's declared answers carry; values reads them now, for what the person
   * agreed to, and without it nothing at a provider is changed; modelText is the target's, so the ssh
   * config names the socket as the agent sees it.
   */
  grant(input: {
    tenantId: string;
    plugin: string;
    home: string;
    sockets: string;
    record: (values: Record<string, unknown>) => Promise<void>;
    values?: () => Readonly<Record<string, unknown>>;
    modelText?: (text: string) => string;
  }): Access | undefined {
    const declared = new Map(
      Object.entries(this.declared(input.plugin)).map(([name, each]) => [
        name,
        { ...each, name },
      ]),
    );
    if (declared.size === 0) return undefined;
    const token = crypto.randomUUID();
    const grant: Grant = {
      tenantId: input.tenantId,
      plugin: input.plugin,
      declared,
      home: input.home,
      sockets: input.sockets,
      ssh: new Map(),
      held: new Map(),
      record: input.record,
      values: input.values,
      // Seatbelt shows the model host paths, so a target that maps none leaves the socket's as it is.
      modelText: input.modelText ?? ((text) => text),
    };
    this.grants.set(token, grant);
    const base = `http://127.0.0.1:${String(this.server.port)}/${token}`;
    const lines = [...declared.values()].map((each) =>
      this.describe(grant, each, `${base}/${each.name}`),
    );
    return {
      note: [
        "Credentials. Builder holds them and adds them for you; you never see a key or token.",
        ...lines,
      ].join("\n"),
      close: async () => {
        this.grants.delete(token);
        await Promise.all(
          [...grant.ssh.keys()].map((name) => closeSsh(grant, name)),
        );
      },
    };
  }

  private describe(grant: Grant, each: Declaration, at: string) {
    const state = this.credentials.has(
      grant.tenantId,
      credentialProvider(each.name),
    )
      ? "connected"
      : "not connected";
    if (each.sends !== "ssh")
      return `- ${each.name} (${each.about}), ${state}: send what you would send to ${each.origin} to ${at} instead, same path and query. Builder adds the credential unless you send that header yourself.`;
    const open = `curl -sX POST ${at}/ssh opens it and answers the server's address; then ssh -F "$HOME/.ssh/config" ${each.name} '<command>', rsync -e "ssh -F $HOME/.ssh/config" to ${each.name}:<path>, or scp -F "$HOME/.ssh/config" to ${each.name}:<path>.`;
    if (!isProvisioned(each))
      return `- ${each.name} (${each.about}), ${state}: ${open}`;
    return `- ${each.name} (${each.about}), ${state}: curl -sX POST ${at}/key answers the public key to put on a server you make. Once it is up, curl -sX POST ${at}/bind -d '{"host":"<its IPv4 address>"}' connects it and opens it. ${open} curl -sX DELETE ${at} forgets it once the server is deleted.`;
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const [token, name, ...tail] = url.pathname.slice(1).split("/");
    if (!token || !name) return answer(404, { error: "no_grant" });
    const rest = tail.length > 0 ? `/${tail.join("/")}` : "";
    const grant = this.grants.get(token);
    if (!grant) return answer(404, { error: "no_grant" });
    const declaration = grant.declared.get(name);
    if (!declaration)
      return answer(403, {
        error: "credential_not_granted",
        granted: [...grant.declared.keys()],
      });
    try {
      if (declaration.sends === "ssh")
        return await this.ssh(grant, declaration, request, rest);
      return await this.forward(
        grant,
        declaration,
        request,
        rest || "/",
        url.search,
      );
    } catch (error) {
      if (error instanceof Refused)
        return answer(error.status, { error: error.code });
      throw error;
    }
  }

  private async forward(
    grant: Grant,
    declaration: HttpDeclaration,
    request: Request,
    path: string,
    search: string,
  ) {
    const target = new URL(`${declaration.origin}${path}${search}`);
    if (target.origin !== declaration.origin)
      return answer(403, { error: "other_origin", origin: declaration.origin });
    const unagreed = notAgreed(grant, request.method, declaration.origin);
    if (unagreed) return unagreed;
    const headers = new Headers(request.headers);
    for (const name of HOP_HEADERS) headers.delete(name);
    const sent = await this.sentHeaders(grant, declaration);
    if (sent instanceof Response) return sent;
    let used = "none";
    for (const [name, value] of Object.entries(sent.headers)) {
      if (headers.has(name)) {
        used = "yours";
        continue;
      }
      headers.set(name, value);
      used = sent.from;
    }
    let upstream: Response;
    try {
      upstream = await fetch(target, {
        method: request.method,
        headers,
        ...(request.body ? { body: request.body, duplex: "half" } : {}),
        redirect: "manual",
      });
    } catch (error) {
      return answer(502, {
        error: "origin_unreachable",
        cause: error instanceof Error ? error.name : "unknown",
      });
    }
    const back = new Headers(upstream.headers);
    for (const name of DECODED_HEADERS) back.delete(name);
    back.set("x-builder-credential", used);
    const declared = declaration.answers?.find(
      ({ to }) => to === `${request.method} ${path}`,
    );
    if (!declared || !upstream.ok)
      return new Response(upstream.body, {
        status: upstream.status,
        headers: back,
      });
    return this.handOver(grant, declaration, declared, upstream, back);
  }

  /**
   * The headers a request to this credential's origin gets: a token an earlier answer handed over in
   * this grant, or else the credential the person saved.
   */
  private async sentHeaders(
    grant: Grant,
    declaration: HttpDeclaration,
  ): Promise<
    { headers: Record<string, string>; from: "added" | "held" } | Response
  > {
    const token = grant.held.get(declaration.name);
    if (token !== undefined) {
      const header =
        declaration.sends === "bearer"
          ? { name: "authorization", prefix: "Bearer " }
          : {
              name: declaration.sends.header,
              prefix: declaration.sends.prefix ?? "",
            };
      return {
        headers: { [header.name]: `${header.prefix}${token}` },
        from: "held",
      };
    }
    const held = await this.credentials.resolve(
      grant.tenantId,
      credentialProvider(declaration.name),
    );
    if (held?.sends === "ssh")
      return answer(409, { error: "not_an_http_credential" });
    // A credential saved for another origin than the manifest declares now is never sent.
    if (held && held.origin !== declaration.origin)
      return answer(409, { error: "credential_origin_changed" });
    return { headers: held?.headers ?? {}, from: "added" };
  }

  /**
   * An answer the credential declares: the token it holds stays with the grant, the values it records
   * are saved before the agent reads a word of it, and the agent gets the rest.
   */
  private async handOver(
    grant: Grant,
    declaration: HttpDeclaration,
    declared: CredentialAnswer,
    upstream: Response,
    back: Headers,
  ) {
    const body = JsonText(await upstream.text());
    if (body instanceof type.errors) {
      return answer(502, {
        error: "answer_not_json",
        status: upstream.status,
        note: `Builder expected JSON from ${declared.to}.`,
      });
    }
    if (declared.holds !== undefined) {
      const token = valueAt(body, declared.holds);
      if (typeof token !== "string" || token === "")
        return answer(502, {
          error: "answer_missing_token",
          field: declared.holds,
        });
      grant.held.set(declaration.name, token);
    }
    if (declared.records)
      await grant.record(
        Object.fromEntries(
          Object.entries(declared.records).map(([name, shape]) => [
            name,
            filled(shape, body),
          ]),
        ),
      );
    for (const path of [
      ...(declared.holds === undefined ? [] : [declared.holds]),
      ...(declared.hides ?? []),
    ])
      removeAt(body, path);
    back.set("content-type", "application/json");
    return new Response(JSON.stringify(body), {
      status: upstream.status,
      headers: back,
    });
  }

  private async ssh(
    grant: Grant,
    declaration: Declaration,
    request: Request,
    rest: string,
  ) {
    const route = `${request.method} ${rest}`;
    // A shell on the server can publish or take down alike, so it opens only on either go-ahead.
    if (route === "POST /ssh" || route === "POST /bind") {
      const unagreed = notAgreed(
        grant,
        "POST",
        `${declaration.name} (over ssh)`,
      );
      if (unagreed) return unagreed;
    }
    if (route === "POST /ssh")
      return answer(200, await this.openSsh(grant, declaration.name));
    if (!isProvisioned(declaration))
      return answer(404, {
        error: "no_route",
        routes: ["POST /ssh"],
        note: "The person connects this server on its screen.",
      });
    if (route === "POST /key")
      return answer(200, {
        publicKey: await this.credentials.runKey(
          grant.tenantId,
          declaration.name,
        ),
      });
    if (route === "POST /bind") {
      const server = BindBody(await request.text());
      if (server instanceof type.errors)
        return answer(400, {
          error: "invalid_address",
          problem: server.summary,
        });
      await this.credentials.bindRunKey(
        grant.tenantId,
        declaration.name,
        server,
      );
      return answer(200, await this.openSsh(grant, declaration.name));
    }
    if (route === "DELETE " || route === "DELETE /") {
      await closeSsh(grant, declaration.name);
      await this.credentials.forgetRunKey(grant.tenantId, declaration.name);
      return answer(200, { forgotten: true });
    }
    return answer(404, {
      error: "no_route",
      routes: ["POST /ssh", "POST /key", "POST /bind", "DELETE"],
    });
  }

  private async openSsh(grant: Grant, name: string) {
    const held = await this.credentials.resolve(
      grant.tenantId,
      credentialProvider(name),
    );
    if (held?.sends !== "ssh") throw new Refused(404, "not_connected");
    await closeSsh(grant, name);
    const address = await serverAddress(held.host);
    const hostKey = await pinnedHostKey(address, held.port, held.hostKey);
    const socket = join(
      grant.sockets,
      `k-${crypto.randomUUID().slice(0, 8)}.sock`,
    );
    const relaySocket = join(
      grant.sockets,
      `r-${crypto.randomUUID().slice(0, 8)}.sock`,
    );
    const agent = await startAgent(socket, held.privateKey);
    let relay: Server | undefined;
    let sockets = new Set<Socket>();
    try {
      ({ relay, sockets } = await relayTo(relaySocket, address, held.port));
      await chmod(relaySocket, 0o600);
    } catch (error) {
      for (const active of sockets) active.destroy();
      sockets.clear();
      if (relay) {
        const activeRelay = relay;
        await new Promise<void>((resolve) =>
          activeRelay.close(() => resolve()),
        );
      }
      agent.kill();
      await agent.exited;
      await rm(socket, { force: true });
      await rm(relaySocket, { force: true });
      throw error;
    }
    const entry = [
      `Host ${name}`,
      `  HostName ${name}`,
      `  ProxyCommand ${sshProxyCommand(grant.modelText(relaySocket))}`,
      `  User ${held.user}`,
      `  IdentityAgent "${grant.modelText(socket)}"`,
      `  HostKeyAlias ${name}`,
      // ssh reads ~ as the account's home, not the sandbox's HOME, so the variable names it.
      "  UserKnownHostsFile ${HOME}/.ssh/known_hosts",
      "  GlobalKnownHostsFile /dev/null",
      "  StrictHostKeyChecking yes",
      "  BatchMode yes",
      "  ServerAliveInterval 15",
    ].join("\n");
    grant.ssh.set(name, {
      agent,
      relay,
      sockets,
      socket,
      relaySocket,
      entry,
      knownHost: `${name} ${hostKey}`,
    });
    await writeSshConfig(grant.home, [...grant.ssh.values()]);
    return {
      host: name,
      address: held.host,
      ssh: `ssh -F "$HOME/.ssh/config" ${name}`,
    };
  }
}
