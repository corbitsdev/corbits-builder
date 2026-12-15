import { defineSurface, type ScreenStatus } from "@corbits-builder/plugin";
import { type } from "arktype";
import { changesAt, publishState, type Publishing } from "./state.ts";

const minutesText = (count: number) =>
  count === 1 ? "1 minute" : `${String(count)} minutes`;

const KEEP_YOUR_APP = "Keep your app";

// What the person reads in the Publish tab and at the top right of the room.
export const text = {
  tab: "Publish",
  status: {
    published: "Published",
    hosting: "Hosting",
    // While the link to keep an app on a temporary account works.
    keep: KEEP_YOUR_APP,
    // Once the deadline to keep the app passed: it may have been removed, and only the person can
    // say whether they kept it.
    keepPassed: "Check your app",
  },
  published: "Your app is published",
  hosting: "Hosting for your app",
  // An app on a temporary account, which the person keeps by signing in at the place.
  keep: {
    heading: KEEP_YOUR_APP,
    lead: (place: string) =>
      `Your app is on a temporary ${place} account. Sign in there, or make a free account, to keep it. Otherwise ${place} removes it when the time runs out.`,
    left: (minutes: number) => {
      if (minutes < 1) return "Less than a minute left";
      if (minutes < 60) return `${minutesText(minutes)} left`;
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      const hoursText = hours === 1 ? "1 hour" : `${String(hours)} hours`;
      return rest === 0
        ? `${hoursText} left`
        : `${hoursText} ${minutesText(rest)} left`;
    },
    action: "Keep my app",
    share: "Share the address once you've kept it.",
    already: "Kept it already?",
    kept: "I kept it",
    // Asked before the link is cleared, since it cannot be shown again.
    sure: {
      lead: (place: string) =>
        `Say yes only after you've kept it at ${place}, because the Keep my app button won't come back.`,
      yes: "Yes, I kept it",
      notYet: "Not yet",
    },
    saving: "Saving…",
    // The deadline to keep it passed, and nobody knows whether it was kept.
    passed: {
      heading: "The time to keep your app has passed",
      lead: (place: string) =>
        `If you kept it at ${place}, it's yours and still at its address. If not, ${place} has removed it.`,
      // Asks which it was; either answer clears the notice.
      which: "Did you keep it?",
      // Says the app was not kept, so Builder no longer counts it as published.
      gone: "I didn't keep it",
    },
  },
  // Where the app is hosted and what that costs, as one more fact beside its address: "Hosted on
  // Example Host · $6 a month". A place that does not state its price still bills for it.
  holding: {
    hosted: (place: string, costs: string | undefined) =>
      `Hosted on ${place} · ${costs ?? "billed there"}`,
    // Before anything is published there, when the start date is the only date in the tab.
    since: (place: string, costs: string | undefined, at: string) =>
      `Hosting on ${place} since ${new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" })} · ${costs ?? "billed there"}`,
    options: (place: string) => `Options for hosting on ${place}`,
    // For hosting the person removed themselves, which Builder cannot see.
    gone: (place: string) => `I already removed it from ${place}…`,
    // Asked again in the menu, because saying it by mistake hides a real cost.
    sure: (place: string) => `Yes, it's gone from ${place}`,
  },
  // The address as a screen reader hears its link.
  addressLabel: (url: string) => `Address: ${url}`,
  open: "Open",
  publishedAt: (at: string) =>
    `Published ${new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`,
};

// A keep link with time left needs the person, and after its deadline a published app may have been
// removed.
const statusOf = ({ release, keep }: Publishing): ScreenStatus => {
  if (keep !== null && !keep.passed)
    return { label: text.status.keep, mark: "needs_you", icon: "cloud-upload" };
  if (keep !== null)
    return {
      label: text.status.keepPassed,
      mark: "needs_you",
      icon: "cloud-alert",
    };
  if (release !== null)
    return {
      label: text.status.published,
      mark: "done",
      icon: "cloud-check",
      tone: "success",
    };
  return { label: text.status.hosting, icon: "cloud-check", tone: "neutral" };
};

export default defineSurface({
  slot: "corner",
  persistence: "pinned",
  entries: { "top-right": { status: statusOf } },
  state: publishState,
  changesAt,
  input: type({ "+": "reject" }),
  output: type({ "+": "reject" }),
  describe: {
    says: { label: () => text.tab },
    summary:
      "Shows the person where the app is published and when, what a publish target holds for it and what that costs, and the link to keep an app published on a temporary account.",
    when: "Something is published or held for the project, or an app waits to be kept.",
    unless: "Nothing is published or held for the project.",
    fields: {},
  },
});
