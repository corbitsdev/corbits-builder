import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  startBuilderServer,
  stopBuilderServer,
  type ServerHandle,
} from "./harness.ts";

type SignedUpUser = {
  cookie: string;
  workspaceId: string;
};

function extractCookieHeader(response: Response): string {
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    return cookies
      .map((entry) => entry.split(";")[0]?.trim() ?? "")
      .filter((pair) => pair.length > 0)
      .join("; ");
  }
  const single = response.headers.get("set-cookie") ?? "";
  return single.split(";")[0]?.trim() ?? "";
}

async function signUpUser(
  baseUrl: string,
  name: string,
  email: string,
  password: string,
): Promise<SignedUpUser> {
  const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ name, email, password }),
  });
  expect(res.status).toBe(200);
  const cookie = extractCookieHeader(res);
  expect(cookie.length).toBeGreaterThan(0);

  const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
    headers: { cookie },
  });
  expect(wsRes.status).toBe(200);
  const body = (await wsRes.json()) as { data: { id: string; name: string }[] };
  expect(body.data.length).toBeGreaterThanOrEqual(1);
  const workspaceId = body.data[0]?.id ?? "";
  expect(workspaceId.startsWith("ws-")).toBe(true);
  return { cookie, workspaceId };
}

describe("Builder multi-user auth, RBAC, and CSRF E2E", () => {
  let builder: ServerHandle | undefined;
  let userA: SignedUpUser | undefined;
  let userB: SignedUpUser | undefined;

  beforeAll(async () => {
    builder = await startBuilderServer({ singleUser: false });
  });

  afterAll(async () => {
    await stopBuilderServer(builder);
  });

  test("1. Sign up User A and User B with isolated auto-created workspaces", async () => {
    if (!builder) throw new Error("Builder server did not start.");
    const suffix = crypto.randomUUID().slice(0, 8);
    userA = await signUpUser(
      builder.baseUrl,
      "Alice",
      `alice-${suffix}@example.com`,
      "StrongPass!1234",
    );
    userB = await signUpUser(
      builder.baseUrl,
      "Bob",
      `bob-${suffix}@example.com`,
      "StrongPass!5678",
    );
    expect(userA.workspaceId).not.toBe(userB.workspaceId);
  });

  test("2. Cross-tenant IDOR is denied with 403", async () => {
    if (!builder || !userA || !userB) throw new Error("Users not initialized.");
    const res = await fetch(
      `${builder.baseUrl}/api/tenants/${userA.workspaceId}/projects`,
      { headers: { cookie: userB.cookie } },
    );
    expect(res.status).toBe(403);
  });

  test("3. Cross-origin CSRF write is rejected with 403", async () => {
    if (!builder || !userA) throw new Error("User A not initialized.");
    const res = await fetch(`${builder.baseUrl}/api/workspaces`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: userA.cookie,
        origin: "https://evil.example",
      },
      body: JSON.stringify({ name: "CSRF Workspace" }),
    });
    expect(res.status).toBe(403);
  });

  test("4. Session revocation invalidates cookie on sign-out", async () => {
    if (!builder || !userA) throw new Error("User A not initialized.");
    const signOut = await fetch(`${builder.baseUrl}/api/auth/sign-out`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: userA.cookie,
        origin: builder.baseUrl,
      },
      body: JSON.stringify({}),
    });
    expect(signOut.status).toBe(200);

    const afterRevoke = await fetch(`${builder.baseUrl}/api/workspaces`, {
      headers: { cookie: userA.cookie },
    });
    expect(afterRevoke.status).toBe(401);
  });

  test("5. 404 response does not leak Set-Cookie headers", async () => {
    if (!builder) throw new Error("Builder server did not start.");
    const res = await fetch(`${builder.baseUrl}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});
