/**
 * The hub's credential and server key routes, as the credential calls make them, for a workspace
 * "ws" and its project "p1": every credential kept in memory. `fetch` answers in their place. For
 * tests only.
 */

// The public half of the one key the stubbed server key routes hand out.
const ISSUED_KEY = "ssh-ed25519 AAAA builder-abcdefghijkl";

type Row = Record<string, unknown> & { id: string; tenantId: string };

// What the hub answers of a credential beside its name, kind and where it is sent.
export const credentialFields = {
  ownerUserId: null,
  description: null,
  expiresAt: null,
  metadata: {},
  createdAt: "2026-01-01",
};

export function hubStub() {
  const credentials: Row[] = [];
  // How the server key routes answer: a read finds no key, an ask for a key is given ISSUED_KEY, and
  // a connect answers with the refusal when one is set and as connected otherwise.
  const serverKeys = {
    refusal: undefined as { status: number; code: string } | undefined,
  };
  const chain = (tenant: string) => (tenant === "p1" ? ["p1", "ws"] : [tenant]);
  // The credential a key in a request body becomes, as the hub answers it.
  const keyed = (key: { origin: string; sends?: unknown }) => ({
    kind:
      key.sends === undefined
        ? "api-key"
        : key.sends === "bearer"
          ? "http"
          : "http-header",
    origin: key.origin,
    address: null,
    // Kept for a test to read; the hub never answers a key or how it is sent.
    sends: key.sends,
  });
  let next = 0;
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const serverKey = (method: string, step: string | undefined) => {
    if (method === "GET") return json({ code: "server_key_not_issued" }, 404);
    if (step === "key") return json({ publicKey: ISSUED_KEY, state: "issued" });
    if (serverKeys.refusal)
      return json({ code: serverKeys.refusal.code }, serverKeys.refusal.status);
    return json({
      publicKey: ISSUED_KEY,
      state: "bound",
      address: "203.0.113.5",
    });
  };
  const notFound = () =>
    json({ error: { code: "not_found", message: "" } }, 404);
  const fetch = async (request: Request) => {
    const url = new URL(request.url);
    const { method } = request;
    const text = await request.text();
    const body = text === "" ? undefined : JSON.parse(text);
    const [, , , tenant = "", kind = "", ...rest] = url.pathname.split("/");
    if (kind === "server-keys") return serverKey(method, rest[1]);
    const id = decodeURIComponent(rest.join("/"));
    if (method === "GET" && id.startsWith("resolve/")) {
      const name = id.slice("resolve/".length);
      const held = chain(tenant)
        .map((owner) =>
          credentials.find(
            (row) => row.tenantId === owner && row["name"] === name,
          ),
        )
        .find((row) => row !== undefined);
      return held ? json(held) : notFound();
    }
    if (method === "GET" && id === "")
      return json({
        data: credentials.filter((row) => row.tenantId === tenant),
        nextCursor: null,
      });
    if (method === "POST") {
      const { name, secret, ...key } = body;
      const created = {
        id: `credential-${++next}`,
        tenantId: tenant,
        name,
        status: "active",
        ...credentialFields,
        ...keyed(key),
        secret,
      };
      credentials.push(created);
      return json(created, 201);
    }
    const row = credentials.find(
      (held) => held.id === id && chain(tenant).includes(held.tenantId),
    );
    if (!row) return notFound();
    if (method === "GET") return json(row);
    if (method === "PATCH") {
      const { key, ...rest } = body;
      if (key !== undefined)
        Object.assign(row, keyed(key), { secret: key.secret });
      return json(Object.assign(row, rest));
    }
    credentials.splice(credentials.indexOf(row), 1);
    return new Response(null, { status: 204 });
  };
  return { credentials, serverKeys, fetch };
}
