import {
  DEFAULT_NOTIFICATIONS,
  Presence,
  type NotificationFeed,
} from "@corbits-builder/schemas/notifications";
import { type } from "arktype";
import { personOf } from "../auth/auth.ts";
import {
  readJsonBody,
  refuse,
  requireParam,
  type Router,
} from "../auth/router.ts";
import type { Store } from "../db/store.ts";
import { eventStream } from "../projects/project-routes-helpers.ts";
import type { Standings } from "../projects/standings.ts";
import type { Settings } from "../settings/settings.ts";

const BASE = "/api/tenants/:tenantId/notifications";
// A focused page repeats its report every 30 s, so a late one does not make the person away.
const HERE_MS = 60_000;
const PING_MS = 25_000;

const personKey = (tenantId: string, userId: string) => `${tenantId}:${userId}`;

/** The notification feed: where a workspace's projects stand, with the asking person's preferences. */
export class Notifications {
  private readonly lastHere = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly settings: Pick<Settings, "preferencesFor">,
    private readonly standings: Standings,
  ) {
    // A rename or a changed setting sends no session event.
    store.subscribe(() => standings.reread());
  }

  /** Everything that person's places need. */
  feed(tenantId: string, userId: string): NotificationFeed {
    return {
      projects: this.standings.of(tenantId),
      // What Builder does until the person chooses.
      preferences:
        this.settings.preferencesFor(tenantId, userId).notifications ??
        DEFAULT_NOTIFICATIONS,
      here: this.here(tenantId, userId),
    };
  }

  /** Whether that person reported looking at Builder within the last minute. */
  private here(tenantId: string, userId: string): boolean {
    const at = this.lastHere.get(personKey(tenantId, userId));
    return at !== undefined && Date.now() - at < HERE_MS;
  }

  mount(router: Router): void {
    router.get(BASE, async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const person = personOf(this.store, request);
      if (!person) return refuse(401, "unauthenticated", "Sign in first.");
      // A first feed without the unopened projects would take back what a page that stayed open
      // across a restart shows of them.
      await this.standings.pickedUp(tenantId);
      return eventStream(request, (send) => {
        let sent = "";
        const update = () => {
          const feed = this.feed(tenantId, person.id);
          const next = JSON.stringify(feed);
          if (next === sent) return;
          sent = next;
          send("feed", feed);
        };
        update();
        const stop = this.standings.subscribe(update);
        // Proxies drop a connection that stays silent.
        const ping = setInterval(() => send("ping", {}), PING_MS);
        return () => {
          clearInterval(ping);
          stop();
        };
      });
    });

    router.post(`${BASE}/here`, async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const person = personOf(this.store, request);
      if (!person) return refuse(401, "unauthenticated", "Sign in first.");
      const body = Presence(await readJsonBody(request));
      if (body instanceof type.errors)
        return refuse(400, "invalid_presence", body.summary);
      const key = personKey(tenantId, person.id);
      const was = this.here(tenantId, person.id);
      if (body.here) this.lastHere.set(key, Date.now());
      else this.lastHere.delete(key);
      // The feed says whether the person is here, so their arriving or leaving is news for it.
      if (was !== body.here) this.standings.changed();
      if (body.here && body.projectId)
        this.standings.seen(tenantId, body.projectId);
      return new Response(null, { status: 204 });
    });
  }
}
