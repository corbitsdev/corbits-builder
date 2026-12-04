import { defineScreen, parsed } from "@corbits-builder/plugin";
import {
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
  PublishHolding,
  PublishKeep,
  PublishRelease,
  takeDownStands,
} from "@corbits-builder/publish-contract";
import { type } from "arktype";
import {
  CloudflareSite,
  PRIVACY_POLICY,
  SITE,
  TARGET,
  TERMS,
  TERMS_OF_SERVICE,
} from "../target.ts";

// The person's answer: they accepted Cloudflare's terms for a temporary account, or saved a key
// for their own account (to take the app down when takeDown is set). A settled screen draws only
// from its answer, so the answer records which one it was.
export const Output = type({
  "+": "reject",
  account: "'temporary'",
  accepted: "true",
}).or({ "+": "reject", account: "'own'", saved: "true", "takeDown?": "true" });

// Whether the app is already in a temporary account: none (nothing this screen mentions), keepable
// (the person can still keep it) or lapsed (the time to keep it has passed).
export type Temporary = "none" | "keepable" | "lapsed";

/**
 * The screen's mode. In publish mode the person chooses an account. In takeDown mode they already
 * agreed on the take-down screen, and only a key for the app's account will do. For an app in a
 * temporary account they never said they kept, `unkept` says when Cloudflare removes it by itself.
 */
export type Prepared =
  | { mode: "publish"; temporary: Temporary }
  | { mode: "takeDown"; unkept?: { until: string; passed: boolean } };

// A time as the person reads it, such as "Nov 19, 2026, 3:40 PM".
const when = (at: string) =>
  new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

// What the person reads on this screen.
export const text = {
  label: "Your Cloudflare account",
  title: "Publish to Cloudflare",
  // The two ways to publish, as the choice at the top of the card names them.
  ways: {
    label: "How to publish",
    temporary: "Without an account",
    own: "My Cloudflare account",
  },
  temporary: {
    // Removal is not to be missed, so it stays with the lead; the rest is help.
    about:
      "Your app goes online right away, on a temporary account. Cloudflare removes it after about an hour unless you keep it from the Publish tab, by signing in or making a free account.",
    help: "You'll need that account to publish changes later.",
    acceptBefore: "I accept Cloudflare's ",
    terms: "Terms of Service",
    and: " and ",
    privacy: "Privacy Policy",
    go: "Publish without an account",
  },
  own: {
    // Account API tokens, and the permission names Cloudflare's dashboard gives them:
    // https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/
    // https://developers.cloudflare.com/fundamentals/api/reference/permissions/
    // The token field's label, then how to make the token.
    label: "Paste an API token from your Cloudflare dashboard",
    help: "Make it under Manage account, then Account API tokens, with these permissions: Workers Scripts Edit, D1 Edit and Account Settings Read.",
  },
  // For an app already on Cloudflare in a temporary account Builder made.
  already: {
    keepable:
      "Your app is on a temporary account. To publish changes to it, keep it from the Publish tab first, then add a token for that account below.",
    lapsed:
      "The time to keep your app has passed. If you kept it, add a token for that account below to publish changes.",
  },
  alreadyHelp: {
    keepable:
      "If you publish without an account instead, you get a new copy at a new address, and Builder can no longer keep the first one.",
    lapsed:
      "If not, Cloudflare has removed it, and publishing without an account makes a new copy at a new address.",
  },
  // Once the person agreed to take the app down and no key for its account is saved.
  takeDown: {
    title: "Take your app down from Cloudflare",
    about:
      "To take it down, Builder needs an API token for the Cloudflare account your app is in.",
    // What happened and what Builder needs lead; when Cloudflare removes it by itself is help.
    pending:
      "Your app is on a temporary account. If you kept it, Builder needs an API token for that account to take it down.",
    pendingHelp: (until: string) =>
      `If you don't keep it, Cloudflare removes it on ${when(until)} anyway, so there may be nothing to do.`,
    passed:
      "Your app went out on a temporary account. If you kept it, Builder needs an API token for that account to take it down.",
    passedHelp: (until: string) =>
      `If you never kept it, Cloudflare removed it on ${when(until)}, so there's nothing to take down.`,
  },
  terms: { href: TERMS_OF_SERVICE },
  privacy: { href: PRIVACY_POLICY },
  settled: {
    temporary: "Publish without an account",
    own: "Cloudflare token saved",
  },
};

/**
 * Whether the person agreed to take down the current release: their go-ahead names this target,
 * and the recorded release is the one they were shown.
 */
function agreedToTakeDown(project: Readonly<Record<string, unknown>>) {
  return takeDownStands(
    project[PUBLISH_TAKE_DOWN],
    TARGET,
    parsed(PublishRelease(project[PUBLISH_RELEASE])),
    parsed(PublishHolding(project[PUBLISH_HOLDING])),
  );
}

export default defineScreen({
  input: type({ "+": "reject" }),
  output: Output,
  // When the person agreed to take the app down, the screen shows only that. Otherwise what they
  // are told depends on whether the app is in a temporary account on Cloudflare and whether it can
  // still be kept; the account itself is not shown. A temporary account the app never reached is
  // recorded too, and changes nothing here. The screen checks only whether a keep link is
  // recorded, not the link itself. Once the person cleared it, because they kept the app or saw it
  // gone, the screen does not say that Cloudflare removes the app by itself.
  prepare: (_input, _data, project): Prepared => {
    const site = parsed(CloudflareSite(project[SITE]));
    const release = parsed(PublishRelease(project[PUBLISH_RELEASE]));
    const onTemporary = site?.temporary === true && release?.target === TARGET;
    const keepUntil = onTemporary ? site.keepUntil : undefined;
    const passed =
      keepUntil !== undefined && new Date(keepUntil).getTime() <= Date.now();
    if (agreedToTakeDown(project)) {
      const keeping = parsed(PublishKeep(project[PUBLISH_KEEP])) !== undefined;
      return keepUntil === undefined || !keeping
        ? { mode: "takeDown" }
        : { mode: "takeDown", unkept: { until: keepUntil, passed } };
    }
    if (!onTemporary) return { mode: "publish", temporary: "none" };
    return {
      mode: "publish",
      temporary: keepUntil !== undefined && !passed ? "keepable" : "lapsed",
    };
  },
  // Only this answer records an acceptance, and it is good for one temporary account. Choosing
  // their own account clears any earlier acceptance, so it cannot create a temporary account later.
  writes: {
    [TERMS]: (output) =>
      output.account === "temporary" ? new Date().toISOString() : null,
  },
  describe: {
    says: {
      label: () => text.label,
      chose: (output) => text.settled[output.account],
    },
    summary:
      'Offers the person two ways to publish the app to Cloudflare: without a Cloudflare account, where they accept Cloudflare\'s Terms of Service and Privacy Policy and then have about an hour to keep the app from the Publish tab; or with their own Cloudflare account, by saving a token for it. The answer is { account: "temporary", accepted: true }, saving their acceptance as cloudflare.terms, or { account: "own", saved: true }, clearing any earlier acceptance; the publish can then start. Once the person agreed on publish take-down to take the app down, it asks only for a token for the account the app is in, saying, for an app in a temporary account they never said they kept, when Cloudflare removes it by itself; the answer is then { account: "own", saved: true, takeDown: true }, and the take-down can start.',
    when: "The app is to be published to Cloudflare and neither a Cloudflare token is saved nor has the person accepted Cloudflare's terms for a new temporary account within the hour, or they want to change which account it goes to; or they agreed to take it down from Cloudflare and no token is saved.",
    unless:
      "A Cloudflare token is saved or cloudflare.terms was set within the hour, and they did not ask to change it.",
    fields: {},
  },
});
