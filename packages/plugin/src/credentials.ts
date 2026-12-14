import { type } from "arktype";
import { ToolCredentialHandle } from "@intx/types/package-json";

// Plain http only to this machine, so an end-to-end test can stand up its upstream locally.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

const isSecure = (url: URL) =>
  url.protocol === "https:" ||
  (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));

// An address a sign-in sends the person or a code to. It has no user, query or fragment: those
// could carry a secret or change where the request lands, and the server adds its own query.
const SignInAddress = type("string.url").narrow((address, ctx) => {
  const url = new URL(address);
  return (
    (isSecure(url) &&
      url.username === "" &&
      url.password === "" &&
      !/[?#]/.test(address)) ||
    ctx.mustBe(
      "an https address with no user, query or fragment, such as https://example.com/oauth/token",
    )
  );
});

// Where in the provider's token answer a field sits, as dot-separated keys, such as info.team_name.
const AnswerPath = type(/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/).describe(
  "dot-separated keys of the token answer, such as info.team_name",
);

// How the person signs in at the provider instead of pasting a key. The server gets a client id by
// registering once at client.register. The token the sign-in gets is sent as a bearer token, like a
// pasted key. account says where the token answer names the account or team that signed in, so the
// person sees what they connected. The server knows no provider's answer, so the manifest says where
// to look.
const SignIn = type({
  "+": "reject",
  authorize: SignInAddress,
  token: SignInAddress,
  "revoke?": SignInAddress,
  scopes: type("string > 0").array(),
  client: { "+": "reject", register: SignInAddress },
  "account?": { "+": "reject", name: AnswerPath, "id?": AnswerPath },
});
export type SignIn = typeof SignIn.infer;

// A secret a plugin's tools use, declared by how it is sent, with the plugin's screen action that
// shows its form.
//
// An http credential names the origin it may be sent to and how it is sent: as a bearer token
// through Interchange's http provider, or in a named header through its http-header provider. A
// bearer credential with signIn can also be had by signing in, and its form may still take a pasted
// key. Only a bearer credential signs in, because a sign-in's token is sent as a bearer token.
//
// An ssh credential names no origin: the person gives the server's address with the key, and
// Interchange's ssh provider runs commands on that one server only. The server makes a provisioned ssh
// credential for the plugin's actions that say they provision it. No person types it, so it has no
// form.
//
// notNeededWhile names a project value that lets the plugin's actions start without the key while
// it is set, for a plugin that has a way to work without one. Its tools then find the key missing
// and take that way. A provisioned credential has no notNeededWhile: only the plugin's runs make
// it, so nothing the person sets can replace it.
const HttpOrigin = type("string.url").narrow((origin, ctx) => {
  const url = new URL(origin);
  return (
    (url.origin === origin && isSecure(url)) ||
    ctx.mustBe("an https origin, such as https://api.example.com")
  );
});
// What the host does with one answer from an http credential's origin, matched by method and path.
// The agent's requests pass through the host, so it can keep what the agent must not hold and save
// what must not wait for the agent: holds names a token in the answer that the run's later requests
// send as the bearer, which the agent never reads; hides names fields the agent does not see; and
// records saves project values the moment the answer arrives, each field either { "from": a dotted
// path in the answer } or a literal.
export const CredentialAnswer = type({
  "+": "reject",
  to: type(/^(GET|POST|PUT|PATCH|DELETE) \/\S*$/).describe(
    "a method and path, such as POST /v2/droplets",
  ),
  "holds?": "string > 0",
  "hides?": "string[]",
  "records?": { "[string]": "unknown" },
});
export type CredentialAnswer = typeof CredentialAnswer.infer;

const HttpCredentialDeclaration = type({
  "+": "reject",
  about: "string > 0",
  origin: HttpOrigin,
  sends: "'bearer'",
  "signIn?": SignIn,
  screen: "string > 0",
  "notNeededWhile?": "string > 0",
  "notNeededMaxAgeMs?": "number > 0",
  "answers?": CredentialAnswer.array(),
}).or({
  "+": "reject",
  about: "string > 0",
  origin: HttpOrigin,
  sends: {
    "+": "reject",
    header: type(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/).describe(
      "an HTTP header name",
    ),
    "prefix?": "string > 0",
  },
  screen: "string > 0",
  "notNeededWhile?": "string > 0",
  "notNeededMaxAgeMs?": "number > 0",
  "answers?": CredentialAnswer.array(),
});
const SshCredentialDeclaration = type({
  "+": "reject",
  about: "string > 0",
  sends: "'ssh'",
  screen: "string > 0",
  "notNeededWhile?": "string > 0",
  "notNeededMaxAgeMs?": "number > 0",
}).or({
  "+": "reject",
  about: "string > 0",
  sends: "'ssh'",
  provisioned: "true",
});
export const CredentialDeclaration = HttpCredentialDeclaration.or(
  SshCredentialDeclaration,
);
export type HttpCredentialDeclaration = typeof HttpCredentialDeclaration.infer;
export type SshCredentialDeclaration = typeof SshCredentialDeclaration.infer;
export type CredentialDeclaration = typeof CredentialDeclaration.infer;

/** The project value that lets a credential's plugin start without it while set, when it names one. */
export const notNeededWhileOf = (declaration: CredentialDeclaration) => {
  if (!("notNeededWhile" in declaration)) return undefined;
  return declaration.notNeededWhile;
};

/** How long a timestamped notNeededWhile value remains valid, in milliseconds, when declared. */
export const notNeededMaxAgeMsOf = (declaration: CredentialDeclaration) => {
  if (!("notNeededMaxAgeMs" in declaration)) return undefined;
  return declaration.notNeededMaxAgeMs;
};

/** Whether the server makes a credential for its plugin's actions, rather than a person giving it. */
export const isProvisioned = (
  declaration: CredentialDeclaration,
): declaration is Extract<CredentialDeclaration, { provisioned: true }> =>
  "provisioned" in declaration;

// Each credential by the Interchange provider it is saved under, which is also the handle the
// plugin's tools declare it by.
export const Credentials = type
  .Record(ToolCredentialHandle, CredentialDeclaration)
  .onUndeclaredKey("reject");

// Interchange finds a credential by its provider's name up to the root tenant, where model
// providers live; a plugin's names stay apart from those so a plugin is never handed their keys.
export const credentialProvider = (name: string) => `plugin.${name}`;
