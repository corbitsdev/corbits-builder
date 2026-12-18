import { type } from "arktype";

export type BootstrapOptions = {
  baseURL: string;
  email: string;
  password: string;
  name: string;
  tenantSlug: string;
  tenantName: string;
};

export type BootstrapTransport = (
  url: URL,
  init?: RequestInit,
) => Promise<Response>;

/** Makes the bootstrap workspace, owned by the signed-in account; the hub's access service does it. */
export type SeedWorkspace = (input: {
  userId: string;
  name: string;
  slug: string;
}) => Promise<void>;

const MembershipPage = type({
  data: type({
    membershipId: "string",
    tenantId: "string",
    tenantSlug: "string",
    status: "string",
  }).array(),
  "nextCursor?": "string | null",
});
type MembershipSummary = (typeof MembershipPage.infer)["data"][number];

const SessionLookup = type({ user: { id: "string" } });

const Hello = type({
  membershipId: "string",
  tenantId: "string",
  authenticated: "true",
});

function endpoint(baseURL: string, path: string): URL {
  const base = new URL(baseURL);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password
  ) {
    throw new Error("Invalid bootstrap base URL");
  }
  return new URL(path, base);
}

function sessionCookie(response: Response): string {
  const cookies = response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .filter((cookie): cookie is string => Boolean(cookie));
  if (cookies.length === 0)
    throw new Error("Authentication did not establish a session");
  return cookies.join("; ");
}

async function post(
  options: BootstrapOptions,
  path: string,
  body: unknown,
  cookie: string | undefined,
  transport: BootstrapTransport,
): Promise<Response> {
  const url = endpoint(options.baseURL, path);
  return transport(url, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Origin: url.origin,
      ...(cookie === undefined ? {} : { Cookie: cookie }),
    },
    body: JSON.stringify(body),
  });
}

// The stock signed session cookie belongs to this dedicated API account only;
// it is held by the caller and never written as bootstrap output.
async function authenticateBootstrap(
  options: BootstrapOptions,
  transport: BootstrapTransport,
): Promise<string> {
  let response = await post(
    options,
    "/api/auth/sign-in/email",
    {
      email: options.email,
      password: options.password,
    },
    undefined,
    transport,
  );
  if (response.status === 401) {
    await response.body?.cancel();
    response = await post(
      options,
      "/api/auth/sign-up/email",
      {
        email: options.email,
        password: options.password,
        name: options.name,
      },
      undefined,
      transport,
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Bootstrap authentication failed");
  }
  const cookie = sessionCookie(response);
  await response.body?.cancel();
  return cookie;
}

async function sessionUserId(
  options: BootstrapOptions,
  cookie: string,
  transport: BootstrapTransport,
): Promise<string> {
  const response = await transport(
    endpoint(options.baseURL, "/api/auth/get-session"),
    { redirect: "error", headers: { Cookie: cookie } },
  );
  if (!response.ok) throw new Error("Session lookup failed");
  const body = SessionLookup(await response.json());
  if (body instanceof type.errors)
    throw new Error("Invalid session lookup response");
  return body.user.id;
}

async function findMembership(
  options: BootstrapOptions,
  cookie: string,
  transport: BootstrapTransport,
): Promise<MembershipSummary | undefined> {
  let cursor: string | undefined;
  do {
    const url = endpoint(options.baseURL, "/api/me/memberships");
    if (cursor !== undefined) url.searchParams.set("cursor", cursor);
    const response = await transport(url, {
      redirect: "error",
      headers: { Cookie: cookie },
    });
    if (!response.ok) throw new Error("Membership lookup failed");
    const page = MembershipPage(await response.json());
    if (page instanceof type.errors)
      throw new Error("Invalid membership lookup response");
    const found = page.data.find(
      (item) => item.tenantSlug === options.tenantSlug,
    );
    if (found) return found;
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return undefined;
}

async function bootstrapAuthenticated(
  options: BootstrapOptions,
  cookie: string,
  transport: BootstrapTransport,
  seedWorkspace: SeedWorkspace,
): Promise<void> {
  let membership = await findMembership(options, cookie, transport);
  if (membership === undefined) {
    await seedWorkspace({
      userId: await sessionUserId(options, cookie, transport),
      name: options.tenantName,
      slug: options.tenantSlug,
    });
    membership = await findMembership(options, cookie, transport);
  }
  if (membership === undefined || membership.status !== "active")
    throw new Error("Bootstrap membership is not active");
  const hello = await transport(
    endpoint(
      options.baseURL,
      `/api/tenants/${encodeURIComponent(membership.tenantId)}/product/hello`,
    ),
    {
      redirect: "error",
      headers: { Cookie: cookie },
    },
  );
  if (!hello.ok) throw new Error("Authenticated hello failed");
  const body = Hello(await hello.json());
  if (
    body instanceof type.errors ||
    body.membershipId !== membership.membershipId ||
    body.tenantId !== membership.tenantId
  )
    throw new Error("Hello did not confirm the bootstrap membership");
}

async function endBootstrapSession(
  options: BootstrapOptions,
  cookie: string,
  transport: BootstrapTransport,
) {
  const response = await post(
    options,
    "/api/auth/sign-out",
    {},
    cookie,
    transport,
  );
  await response.body?.cancel();
  if (!response.ok) throw new Error("Bootstrap session cleanup failed");
}

/**
 * Signs the setup account in (or up) through the hub's own routes, makes its workspace when it has
 * none, and proves the session reaches it; throws when any step fails.
 */
export async function bootstrapMembership(
  options: BootstrapOptions,
  seedWorkspace: SeedWorkspace,
  transport: BootstrapTransport,
): Promise<void> {
  const cookie = await authenticateBootstrap(options, transport);
  try {
    await bootstrapAuthenticated(options, cookie, transport, seedWorkspace);
  } finally {
    // Setup needs a session only for this pass. Leaving one per retry would
    // make setup non-idempotent and accumulate unused bearer authority.
    await endBootstrapSession(options, cookie, transport);
  }
}
