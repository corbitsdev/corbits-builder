import {
  PluginSignInStart,
  ServerAddress,
  ServerKeyIssue,
  type PersonServerKeyState,
  type PluginCredentials as Declared,
  type PluginSignInState,
} from "@corbits-builder/schemas/settings";
import { type } from "arktype";
import { personOf, requireWorkspaceChange } from "../auth/auth.ts";
import {
  json,
  readJsonBody,
  Refused,
  requireParam,
  type Router,
} from "../auth/router.ts";
import type { Store } from "../db/store.ts";

type PluginCredentialsHost = {
  declared: () => Declared["credentials"];
  start: (
    tenantId: string,
    userId: string,
    name: string,
  ) => Promise<{ id: string; url: string }>;
  disconnect: (tenantId: string, name: string) => Promise<{ code: string }>;
  readOutcome: (
    tenantId: string,
    userId: string | undefined,
    signInId: string,
  ) => PluginSignInState;
  cancelSignIn: (
    tenantId: string,
    userId: string | undefined,
    signInId: string,
  ) => PluginSignInState;
  callback: (url: URL, userId: string | undefined) => Promise<boolean>;
  readServerKey: (tenantId: string, name: string) => PersonServerKeyState;
  issuePersonKey: (
    tenantId: string,
    name: string,
    fresh: boolean,
  ) => Promise<PersonServerKeyState>;
  bindPersonKey: (
    tenantId: string,
    name: string,
    server: ServerAddress,
  ) => Promise<PersonServerKeyState>;
};

const TENANT_BASE = "/api/tenants/:tenantId";
export const CALLBACK_PATH = "/api/oauth/callback";
const CALLBACK_PAGE = {
  title: "Builder sign-in",
  done: "You are signed in. Close this tab and go back to Builder.",
  failed:
    "The sign-in did not finish. Close this tab and try again in Builder.",
};

export function mountPluginCredentialsRoutes(
  router: Router,
  store: Store,
  host: PluginCredentialsHost,
) {
  const requireChange = (request: Request, tenantId: string) =>
    requireWorkspaceChange(
      store,
      request,
      tenantId,
      "A member of this workspace can read its credentials but not change them.",
    );

  router.get(`${TENANT_BASE}/settings/plugin-credentials`, () =>
    json({ credentials: host.declared() }),
  );

  router.post(`${TENANT_BASE}/plugin-sign-ins`, async (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    requireChange(request, tenantId);
    const input = PluginSignInStart(await readJsonBody(request));
    const person = personOf(store, request);
    if (input instanceof type.errors || !person)
      throw new Refused(400, "invalid_sign_in");
    return json(await host.start(tenantId, person.id, input.credential));
  });

  router.post(
    `${TENANT_BASE}/plugin-sign-ins/disconnect`,
    async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      requireChange(request, tenantId);
      const input = PluginSignInStart(await readJsonBody(request));
      if (input instanceof type.errors)
        throw new Refused(400, "invalid_sign_in");
      return json(await host.disconnect(tenantId, input.credential));
    },
  );

  router.get(`${TENANT_BASE}/plugin-sign-ins/:signInId`, (request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const signInId = requireParam(params, "signInId");
    return json(
      host.readOutcome(tenantId, personOf(store, request)?.id, signInId),
    );
  });

  router.post(
    `${TENANT_BASE}/plugin-sign-ins/:signInId/cancel`,
    (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const signInId = requireParam(params, "signInId");
      requireChange(request, tenantId);
      return json(
        host.cancelSignIn(tenantId, personOf(store, request)?.id, signInId),
      );
    },
  );

  router.get(CALLBACK_PATH, async (request, _params, url) => {
    const done = await host.callback(url, personOf(store, request)?.id);
    const words = done ? CALLBACK_PAGE.done : CALLBACK_PAGE.failed;
    const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${CALLBACK_PAGE.title}</title><p>${words}</p>`;
    // This address carried the code, so it stays out of caches and the next page's referrer.
    return new Response(page, {
      status: done ? 200 : 400,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    });
  });

  router.get(`${TENANT_BASE}/server-keys/:name/key`, (_request, params) => {
    const tenantId = requireParam(params, "tenantId");
    const name = requireParam(params, "name");
    return json(host.readServerKey(tenantId, name));
  });

  router.post(
    `${TENANT_BASE}/server-keys/:name/key`,
    async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const name = requireParam(params, "name");
      requireChange(request, tenantId);
      const ask = ServerKeyIssue(await readJsonBody(request));
      if (ask instanceof type.errors) throw new Refused(400, "invalid_issue");
      return json(
        await host.issuePersonKey(tenantId, name, ask.fresh === true),
      );
    },
  );

  router.post(
    `${TENANT_BASE}/server-keys/:name/bind`,
    async (request, params) => {
      const tenantId = requireParam(params, "tenantId");
      const name = requireParam(params, "name");
      requireChange(request, tenantId);
      const server = ServerAddress(await readJsonBody(request));
      if (server instanceof type.errors)
        throw new Refused(400, "invalid_address");
      return json(await host.bindPersonKey(tenantId, name, server));
    },
  );
}
