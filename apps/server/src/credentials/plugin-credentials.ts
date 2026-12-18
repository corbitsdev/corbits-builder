import { isIP } from "node:net";
import { credentialProvider, type SignIn } from "@corbits-builder/plugin";
import { generateServerKey } from "./server-key.ts";
import {
  serverLabel,
  SSH_PORT,
  type PersonServerKeyState,
  type PluginCredentials as Declared,
  type PluginSignInFailure,
  type PluginSignInState,
  type ServerAddress,
} from "@corbits-builder/schemas/settings";
import { type } from "arktype";
import { generateRandomCodeVerifier, generateRandomState } from "oauth4webapi";
import { isSingleUserMode } from "../auth/local-session.ts";
import { Refused, type Router } from "../auth/router.ts";
import { keepDoc, readDoc } from "../db/db.ts";
import type { Store } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  authorizeUrl,
  exchangeCode,
  failureOf,
  refreshTokens,
  registerClient,
  TokenEndpointError,
  type GrantedTokens,
  type OAuthClient,
  type TokenAnswer,
} from "./oauth-client.ts";
import {
  CALLBACK_PATH,
  mountPluginCredentialsRoutes,
} from "./plugin-credentials-routes.ts";
import {
  ALLOW_PRIVATE_ADDRESSES,
  pinnedHostKey,
  proveServerKey,
  readHostKey,
  revokeTokenAt,
  SERVER_USER,
  serverAddress,
  sshOrigin,
} from "./ssh-keys.ts";
import type { CredentialRow, Vault } from "./vault.ts";

/** A credential as a run sends it: headers pinned to one origin, or a key pinned to one server. */
type RunCredential =
  | { sends: "http"; origin: string; headers: Record<string, string> }
  | {
      sends: "ssh";
      host: string;
      port: number;
      user: string;
      privateKey: string;
      hostKey: string;
    };

type SignInCredential = { name: string; origin: string; signIn: SignIn };
type SignInClient = { redirectUri: string; name: string; clientId: string };
// A key a person was given and has not connected yet. Once connected it is the credential itself.
type IssuedKey = {
  tenantId: string;
  name: string;
  publicKey: string;
  sealedPrivateKey: string;
};
type Kept = { clients: SignInClient[]; issued: IssuedKey[] };
type Pending = {
  id: string;
  state: string;
  tenantId: string;
  userId: string;
  credential: SignInCredential;
  clientId: string;
  verifier: string;
  outcome: PluginSignInState;
  expiresAt: number;
};

const CLIENT_NAME = "Builder";
// Long enough to sign in, set up an account or pick a team on the provider's page.
const PENDING_MS = 15 * 60_000;
const TOKEN_TIMEOUT_MS = 30_000;
// A token this close to its expiry is renewed before a run is given it.
const REFRESH_SKEW_MS = 60_000;

const RecordSchema = type("Record<string, unknown>");
const SshSecret = type("string.json.parse").to({
  host: "string",
  port: "number",
  user: "string",
  privateKey: "string",
  hostKey: "string",
});
const HeaderSecret = type("string.json.parse").to({
  header: "string",
  "prefix?": "string",
  value: "string",
});

// The value at a dotted path of the token answer, as text. An email is never kept.
function answered(answer: TokenAnswer, path: string | undefined) {
  if (path === undefined) return undefined;
  let at: unknown = answer;
  for (const key of path.split(".")) {
    const record = RecordSchema(at);
    if (record instanceof type.errors) return undefined;
    at = record[key];
  }
  if (typeof at !== "string" && typeof at !== "number") return undefined;
  const value = String(at);
  return value === "" || value.includes("@") ? undefined : value;
}

export class PluginCredentials {
  private readonly pending = new Map<string, Pending>();
  // Keyed by the sealed secret being renewed, so a credential linked since never joins it.
  private readonly refreshes = new Map<string, Promise<string | undefined>>();
  // Keyed by credential name alone, since every registration here uses this server's one redirect address.
  private readonly registrations = new Map<string, Promise<string>>();
  private readonly redirectUri: string;

  private constructor(
    private readonly vault: Vault,
    private readonly kept: Kept,
    publicURL: URL,
  ) {
    this.redirectUri = new URL(CALLBACK_PATH, publicURL).href;
  }

  static async open(vault: Vault, publicURL: URL): Promise<PluginCredentials> {
    const kept = (await readDoc<Kept>("plugin-credentials")) ?? {
      clients: [],
      issued: [],
    };
    return new PluginCredentials(vault, kept, publicURL);
  }

  private async save() {
    await keepDoc("plugin-credentials", this.kept);
  }

  /** Each credential name the installed plugins declare; where a sign-in goes stays the server's. */
  declared(): Declared["credentials"] {
    return CATALOG.credentials.map(
      (declared): Declared["credentials"][number] => {
        if (declared.sends === "ssh") return declared;
        const { signIn, ...credential } = declared;
        return signIn === undefined
          ? credential
          : { ...credential, signIn: true };
      },
    );
  }

  /** The private halves of keys given out and not yet connected, which the vault does not hold yet. */
  async issuedSecrets(): Promise<string[]> {
    return Promise.all(
      this.kept.issued.map((key) => this.vault.open(key.sealedPrivateKey)),
    );
  }

  /** Whether the tenant holds the credential a plugin's action needs, by its stored name. */
  has(tenantId: string, name: string): boolean {
    return this.vault.held(tenantId, name) !== undefined;
  }

  /** The credential stored under `name` as a run sends it; a sign-in about to expire is renewed first. */
  async resolve(
    tenantId: string,
    name: string,
  ): Promise<RunCredential | undefined> {
    const held = this.vault.held(tenantId, name);
    if (!held) return undefined;
    const provider = this.vault.providerOf(held);
    if (!provider?.apiBaseUrl)
      throw new Error(`${name} has no address it is sent to; save it again.`);
    const secret =
      held.type === "oauth_token"
        ? await this.freshAccess(held)
        : await this.vault.secretOf(tenantId, held.id);
    if (secret === undefined) return undefined;
    if (provider.plugin === "ssh") {
      const parsed = SshSecret(secret);
      if (parsed instanceof type.errors) {
        throw new Error(
          `Stored SSH credential for ${name} is malformed; save it again.`,
        );
      }
      return {
        sends: "ssh",
        host: parsed.host,
        port: parsed.port,
        user: parsed.user,
        privateKey: parsed.privateKey,
        hostKey: parsed.hostKey,
      };
    }
    if (provider.plugin === "http-header") {
      const material = HeaderSecret(secret);
      if (material instanceof type.errors) {
        throw new Error(
          `Stored header credential for ${name} is malformed; save it again.`,
        );
      }
      const value =
        material.prefix === undefined
          ? material.value
          : `${material.prefix} ${material.value}`;
      return {
        sends: "http",
        origin: provider.apiBaseUrl,
        headers: { [material.header]: value },
      };
    }
    return {
      sends: "http",
      origin: provider.apiBaseUrl,
      headers: { authorization: `Bearer ${secret}` },
    };
  }

  private signInOf(name: string): SignInCredential | undefined {
    for (const declared of CATALOG.credentials)
      if (declared.name === name && "origin" in declared && declared.signIn)
        return { name, origin: declared.origin, signIn: declared.signIn };
    return undefined;
  }

  private config({ signIn }: SignInCredential, clientId: string): OAuthClient {
    return {
      clientId,
      authorizeUrl: signIn.authorize,
      tokenUrl: signIn.token,
      redirectUri: this.redirectUri,
      scopes: signIn.scopes,
      tokenTimeoutMs: TOKEN_TIMEOUT_MS,
    };
  }

  private storedClient(name: string) {
    return this.kept.clients.find(
      (client) =>
        client.redirectUri === this.redirectUri && client.name === name,
    )?.clientId;
  }

  // The client the server signs people in as: registered at the provider the first time, then reused.
  private async clientFor(declared: SignInCredential): Promise<string> {
    const { name } = declared;
    const stored = this.storedClient(name);
    if (stored !== undefined) return stored;
    const running = this.registrations.get(name);
    if (running) return running;
    const registering = this.register(declared);
    this.registrations.set(name, registering);
    try {
      return await registering;
    } finally {
      this.registrations.delete(name);
    }
  }

  private async register(declared: SignInCredential): Promise<string> {
    let clientId: string;
    try {
      clientId = await registerClient(declared.signIn.client.register, {
        name: CLIENT_NAME,
        redirectUri: this.redirectUri,
        scopes: declared.signIn.scopes,
      });
    } catch (error) {
      process.stderr.write(
        `Registering at ${declared.name}'s provider failed: ${failureOf(error)}\n`,
      );
      throw new Refused(502, "sign_in_unregistered");
    }
    this.kept.clients.push({
      redirectUri: this.redirectUri,
      name: declared.name,
      clientId,
    });
    await this.save();
    return clientId;
  }

  private async freshAccess(held: CredentialRow): Promise<string | undefined> {
    if (
      held.expiresAt === null ||
      Date.parse(held.expiresAt) - REFRESH_SKEW_MS > Date.now()
    )
      return this.vault.secretOf(held.tenantId, held.id);
    const { sealed } = held;
    const running = this.refreshes.get(sealed);
    if (running) return running;
    const refreshing = this.refreshAccess(held, sealed);
    this.refreshes.set(sealed, refreshing);
    try {
      return await refreshing;
    } finally {
      this.refreshes.delete(sealed);
    }
  }

  private async expireSignIn(held: CredentialRow, sealed: string) {
    await this.vault.revoke(held.tenantId, held.name, sealed);
    return new Refused(409, "sign_in_expired");
  }

  private async refreshAccess(held: CredentialRow, sealed: string) {
    const name = held.name.slice(credentialProvider("").length);
    const declared = this.signInOf(name);
    const clientId = this.storedClient(name);
    const refresh = await this.vault.refreshOf(held.tenantId, held.id);
    if (!refresh?.trim()) throw await this.expireSignIn(held, sealed);
    if (!declared || clientId === undefined)
      throw new Error(
        `The sign-in for ${name} has expired; the person signs in again on its screen.`,
      );
    let tokens: GrantedTokens;
    try {
      tokens = await refreshTokens(
        this.config(declared, clientId),
        refresh,
        Date.now(),
      );
    } catch (error) {
      if (error instanceof TokenEndpointError && error.code === "invalid_grant")
        throw await this.expireSignIn(held, sealed);
      throw new Refused(502, "sign_in_failed");
    }
    const catalogDisabled = this.vault.data.catalog.some(
      (row) =>
        row.tenantId === held.tenantId &&
        row.credentialId === held.id &&
        row.disabled,
    );
    if (catalogDisabled) return undefined;
    await this.vault.hold({
      tenantId: held.tenantId,
      name: held.name,
      shape: { plugin: "http", apiBaseUrl: declared.origin },
      type: "oauth_token",
      secret: tokens.access,
      refresh: tokens.refresh,
      expiresAt:
        tokens.expiresAt === undefined
          ? null
          : new Date(tokens.expiresAt).toISOString(),
      metadata: held.metadata,
      replaces: sealed,
    });
    // The renewed token, or the one linked while this refresh ran.
    const current = this.vault.held(held.tenantId, held.name);
    return current ? this.vault.secretOf(held.tenantId, current.id) : undefined;
  }

  // Only the person who started a sign-in can follow it, and only in its tenant.
  private owned(tenantId: string, userId: string | undefined, id: string) {
    const entry = this.pending.get(id);
    if (!entry || entry.tenantId !== tenantId || entry.userId !== userId)
      throw new Refused(404, "sign_in_not_found");
    if (entry.outcome.status === "pending" && Date.now() > entry.expiresAt)
      this.fail(entry, "sign_in_expired");
    return entry;
  }

  private settle(entry: Pending, outcome: PluginSignInState) {
    if (entry.outcome.status === "pending") entry.outcome = outcome;
  }

  private fail(entry: Pending, code: PluginSignInFailure) {
    this.settle(entry, { status: "failed", code });
  }

  private async start(tenantId: string, userId: string, name: string) {
    const declared = this.signInOf(name);
    if (!declared) throw new Refused(404, "sign_in_unknown");
    const clientId = await this.clientFor(declared);
    // Nothing may wait from here until the entry is set, or two starts at once would both stay pending.
    for (const earlier of this.pending.values())
      if (earlier.tenantId === tenantId && earlier.credential.name === name)
        this.fail(earlier, "sign_in_replaced");
    const entry: Pending = {
      id: crypto.randomUUID(),
      state: generateRandomState(),
      tenantId,
      userId,
      credential: declared,
      clientId,
      verifier: generateRandomCodeVerifier(),
      outcome: { status: "pending" },
      expiresAt: Date.now() + PENDING_MS,
    };
    this.pending.set(entry.id, entry);
    return {
      id: entry.id,
      url: await authorizeUrl(
        this.config(declared, clientId),
        entry.verifier,
        entry.state,
      ),
    };
  }

  /**
   * The provider sends the person back here. The code is exchanged only when the returning browser
   * is signed in to Builder as the person who started the sign-in, so a link someone else started
   * cannot take this person's account. In single-user mode nobody else can start one, and the desktop
   * app's sign-in returns in the system browser, which has no session: the random state is the proof.
   */
  private async callback(
    url: URL,
    userId: string | undefined,
  ): Promise<boolean> {
    const single = (key: string) =>
      url.searchParams.getAll(key).length === 1
        ? (url.searchParams.get(key) ?? undefined)
        : undefined;
    const state = single("state");
    const entry = [...this.pending.values()].find(
      (candidate) =>
        candidate.state === state && candidate.outcome.status === "pending",
    );
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.fail(entry, "sign_in_expired");
      return false;
    }
    if (!isSingleUserMode() && userId !== entry.userId) {
      this.fail(entry, "sign_in_other_session");
      return false;
    }
    const code = single("code");
    if (single("error") !== undefined || code === undefined) {
      this.fail(entry, "sign_in_refused");
      return false;
    }
    let tokens: GrantedTokens;
    try {
      tokens = await exchangeCode(
        this.config(entry.credential, entry.clientId),
        code,
        entry.verifier,
        Date.now(),
      );
    } catch (error) {
      process.stderr.write(
        `Exchanging a code at ${entry.credential.name}'s provider failed: ${failureOf(error)}\n`,
      );
      this.fail(entry, "sign_in_failed");
      return false;
    }
    // Cancelled while the provider answered.
    if (entry.outcome.status !== "pending") return false;
    const { name, origin, signIn } = entry.credential;
    const account = answered(tokens.answer, signIn.account?.name);
    const accountId = answered(tokens.answer, signIn.account?.id);
    try {
      await this.vault.hold({
        tenantId: entry.tenantId,
        name: credentialProvider(name),
        shape: { plugin: "http", apiBaseUrl: origin },
        type: "oauth_token",
        secret: tokens.access,
        refresh: tokens.refresh,
        expiresAt:
          tokens.expiresAt === undefined
            ? null
            : new Date(tokens.expiresAt).toISOString(),
        metadata: {
          oauthProvider: credentialProvider(name),
          ...(account === undefined ? {} : { account }),
          ...(accountId === undefined ? {} : { accountId }),
        },
      });
    } catch (error) {
      process.stderr.write(
        `Saving ${name}'s sign-in failed: ${error instanceof Error ? error.message : "unknown"}\n`,
      );
      this.fail(entry, "sign_in_failed");
      return false;
    }
    this.settle(entry, { status: "done" });
    return true;
  }

  /** Signs out at the provider when the plugin names where, then deletes the credential here. */
  private async disconnect(tenantId: string, name: string) {
    const declared = this.signInOf(name);
    if (!declared) throw new Refused(404, "sign_in_unknown");
    const held = this.vault.held(tenantId, credentialProvider(name));
    if (held?.type !== "oauth_token")
      throw new Refused(404, "sign_in_not_found");
    let revoked = false;
    const { revoke } = declared.signIn;
    const access = await this.vault.secretOf(tenantId, held.id);
    if (revoke !== undefined && access !== undefined) {
      // Revoking the refresh token ends the grant itself, so it goes first while the access token works.
      const refresh = await this.vault.refreshOf(tenantId, held.id);
      const refreshRevoked =
        refresh === undefined ||
        (await revokeTokenAt(
          revoke,
          refresh,
          access,
          "refresh_token",
          TOKEN_TIMEOUT_MS,
        ));
      revoked =
        (await revokeTokenAt(
          revoke,
          access,
          access,
          "access_token",
          TOKEN_TIMEOUT_MS,
        )) && refreshRevoked;
    }
    await this.vault.drop(tenantId, held.id);
    return { code: revoked ? "disconnected" : "provider_may_hold_grant" };
  }

  // Only a server key a person connects, never one a plugin's runs make.
  private personKey(name: string) {
    if (
      !CATALOG.credentials.some(
        (declared) =>
          declared.name === name &&
          declared.sends === "ssh" &&
          !declared.provisioned,
      )
    )
      throw new Refused(404, "server_key_unknown");
  }

  private issuedKey(tenantId: string, name: string) {
    return this.kept.issued.find(
      (key) => key.tenantId === tenantId && key.name === name,
    );
  }

  /** The connected server, else the key waiting to connect one. A key for another server leaves the connected one in use. */
  private heldServerKey(tenantId: string, name: string): PersonServerKeyState {
    const held = this.vault.held(tenantId, credentialProvider(name));
    const publicKey = held?.metadata?.["publicKey"];
    const server = held && this.vault.providerOf(held);
    if (
      typeof publicKey === "string" &&
      server?.plugin === "ssh" &&
      server.apiBaseUrl
    )
      return {
        publicKey,
        state: "bound",
        address: serverLabel(server.apiBaseUrl),
      };
    const issued = this.issuedKey(tenantId, name);
    if (!issued) throw new Refused(404, "server_key_not_issued");
    return { publicKey: issued.publicKey, state: "issued" };
  }

  private async issueServerKey(
    tenantId: string,
    name: string,
    fresh: boolean,
  ): Promise<PersonServerKeyState> {
    const waiting = this.issuedKey(tenantId, name);
    if (waiting && !fresh)
      return { publicKey: waiting.publicKey, state: "issued" };
    const made = await generateServerKey(
      `builder-${crypto.randomUUID().slice(0, 12)}`,
    );
    this.kept.issued = this.kept.issued.filter((key) => key !== waiting);
    this.kept.issued.push({
      tenantId,
      name,
      publicKey: made.publicKey,
      sealedPrivateKey: await this.vault.seal(made.privateKey),
    });
    await this.save();
    return { publicKey: made.publicKey, state: "issued" };
  }

  /**
   * Reads the host key of the server the person named, proves their waiting key signs in to it, and
   * only then saves the key as the plugin's credential in place of any server connected before.
   */
  private async connectServer(
    tenantId: string,
    name: string,
    server: ServerAddress,
  ): Promise<PersonServerKeyState> {
    const issued = this.issuedKey(tenantId, name);
    if (!issued) throw new Refused(409, "server_key_not_issued");
    const port = server.port ?? SSH_PORT;
    const origin = sshOrigin(server.host, port);
    if (
      server.host.startsWith("-") ||
      !URL.canParse(origin) ||
      new URL(origin).pathname !== ""
    )
      throw new Refused(400, "invalid_address");
    const address = await serverAddress(server.host);
    const hostKey = await readHostKey(address, port);
    const privateKey = await this.vault.open(issued.sealedPrivateKey);
    await proveServerKey(address, port, privateKey, hostKey.line);
    await this.vault.hold({
      tenantId,
      name: credentialProvider(name),
      shape: { plugin: "ssh", apiBaseUrl: origin },
      type: "api_key",
      secret: JSON.stringify({
        host: server.host,
        port,
        user: SERVER_USER,
        privateKey,
        hostKey: hostKey.fingerprint,
      }),
      metadata: { publicKey: issued.publicKey },
    });
    this.kept.issued = this.kept.issued.filter((key) => key !== issued);
    await this.save();
    process.stdout.write(
      `A server key was connected for ${name} in ${tenantId}\n`,
    );
    return {
      publicKey: issued.publicKey,
      state: "bound",
      address: serverLabel(origin),
    };
  }

  // Only a server key a plugin's agents make, never one a person connects.
  private provisionedKey(name: string) {
    if (
      !CATALOG.credentials.some(
        (declared) =>
          declared.name === name &&
          declared.sends === "ssh" &&
          declared.provisioned,
      )
    )
      throw new Refused(404, "server_key_unknown");
  }

  /** The public half of the key an agent puts on a server it makes; the private half stays here. */
  async runKey(tenantId: string, name: string): Promise<string> {
    this.provisionedKey(name);
    return (await this.issueServerKey(tenantId, name, false)).publicKey;
  }

  /** Connects the key an agent put on the server it made, at an IP address on SSH's own port. */
  async bindRunKey(
    tenantId: string,
    name: string,
    server: ServerAddress,
  ): Promise<PersonServerKeyState> {
    this.provisionedKey(name);
    if (isIP(server.host) === 0) throw new Refused(400, "invalid_address");
    if ((server.port ?? SSH_PORT) !== SSH_PORT && !ALLOW_PRIVATE_ADDRESSES)
      throw new Refused(422, "address_refused");
    return this.connectServer(tenantId, name, server);
  }

  /** Forgets an agent's server key once the server it was for is gone. */
  async forgetRunKey(tenantId: string, name: string) {
    this.provisionedKey(name);
    const held = this.vault.held(tenantId, credentialProvider(name));
    if (held) await this.vault.drop(tenantId, held.id);
    this.kept.issued = this.kept.issued.filter(
      (key) => key.tenantId !== tenantId || key.name !== name,
    );
    await this.save();
  }

  mount(router: Router, store: Store) {
    mountPluginCredentialsRoutes(router, store, {
      declared: () => this.declared(),
      start: (tenantId, userId, name) => this.start(tenantId, userId, name),
      disconnect: (tenantId, name) => this.disconnect(tenantId, name),
      readOutcome: (tenantId, userId, signInId) =>
        this.owned(tenantId, userId, signInId).outcome,
      cancelSignIn: (tenantId, userId, signInId) => {
        const entry = this.owned(tenantId, userId, signInId);
        this.settle(entry, { status: "cancelled" });
        return entry.outcome;
      },
      callback: (url, userId) => this.callback(url, userId),
      readServerKey: (tenantId, name) => {
        this.personKey(name);
        return this.heldServerKey(tenantId, name);
      },
      issuePersonKey: (tenantId, name, fresh) => {
        this.personKey(name);
        return this.issueServerKey(tenantId, name, fresh);
      },
      bindPersonKey: (tenantId, name, server) => {
        this.personKey(name);
        return this.connectServer(tenantId, name, server);
      },
    });
  }
}

export { pinnedHostKey, Refused, serverAddress };
