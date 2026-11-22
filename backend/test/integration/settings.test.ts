import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";
import { hashPassword } from "../../src/auth/password.js";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});
beforeEach(async () => {
  await resetDatabase();
});
afterAll(async () => {
  await app.close();
  await rawDb.$disconnect();
});

const PASSWORD = "Correct-Horse-Battery-9";
const NEW_PASSWORD = "A-Totally-New-Password-7";
const ADMIN_PASSWORD = "Admin-Pass-123456";

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function signup(email: string, orgName: string) {
  const res = await app.inject({ method: "POST", url: "/auth/signup", payload: { organizationName: orgName, email, password: PASSWORD } });
  return res.json() as { accessToken: string; refreshToken: string; organization: { id: string } };
}

async function adminLogin() {
  await rawDb.platformAdmin.create({ data: { email: "admin@deskly.test", passwordHash: await hashPassword(ADMIN_PASSWORD) } });
  const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@deskly.test", password: ADMIN_PASSWORD } });
  return res.json() as { accessToken: string; refreshToken: string };
}

describe("POST /auth/change-password", () => {
  it("changes the password, ends every session, and the new password logs in while the old one does not", async () => {
    const s = await signup("owner@pw1.test", "PW Org 1");

    const res = await app.inject({
      method: "POST",
      url: "/auth/change-password",
      headers: auth(s.accessToken),
      payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }
    });
    expect(res.statusCode).toBe(200);

    const refresh = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken: s.refreshToken } });
    expect(refresh.statusCode).toBe(401);

    const oldLogin = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "owner@pw1.test", password: PASSWORD } });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "owner@pw1.test", password: NEW_PASSWORD } });
    expect(newLogin.statusCode).toBe(200);
  });

  it("a wrong current password is a 400 (not 401) and counts toward the account lockout", async () => {
    const s = await signup("owner@pw2.test", "PW Org 2");

    const res = await app.inject({
      method: "POST",
      url: "/auth/change-password",
      headers: auth(s.accessToken),
      payload: { currentPassword: "not-my-password-1", newPassword: NEW_PASSWORD }
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Current password is incorrect");

    const user = await rawDb.user.findFirstOrThrow({ where: { email: "owner@pw2.test" } });
    expect(user.failedLoginCount).toBe(1);

    // Password unchanged.
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "owner@pw2.test", password: PASSWORD } });
    expect(login.statusCode).toBe(200);
  });

  it("locks out after repeated wrong current passwords instead of being a free guessing oracle", async () => {
    const s = await signup("owner@pw3.test", "PW Org 3");
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: "POST",
        url: "/auth/change-password",
        headers: auth(s.accessToken),
        payload: { currentPassword: `wrong-guess-${i}-xx`, newPassword: NEW_PASSWORD }
      });
    }
    const res = await app.inject({
      method: "POST",
      url: "/auth/change-password",
      headers: auth(s.accessToken),
      payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }
    });
    expect(res.statusCode).toBe(429);
  });

  it("requires authentication and rejects a weak or identical new password", async () => {
    const s = await signup("owner@pw4.test", "PW Org 4");
    const anon = await app.inject({ method: "POST", url: "/auth/change-password", payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD } });
    expect(anon.statusCode).toBe(401);

    const weak = await app.inject({ method: "POST", url: "/auth/change-password", headers: auth(s.accessToken), payload: { currentPassword: PASSWORD, newPassword: "short" } });
    expect(weak.statusCode).toBe(400);
    const same = await app.inject({ method: "POST", url: "/auth/change-password", headers: auth(s.accessToken), payload: { currentPassword: PASSWORD, newPassword: PASSWORD } });
    expect(same.statusCode).toBe(400);
  });
});

describe("POST /admin/auth/change-password", () => {
  it("changes the admin's password and revokes their refresh tokens", async () => {
    const a = await adminLogin();
    const res = await app.inject({
      method: "POST",
      url: "/admin/auth/change-password",
      headers: auth(a.accessToken),
      payload: { currentPassword: ADMIN_PASSWORD, newPassword: NEW_PASSWORD }
    });
    expect(res.statusCode).toBe(200);

    const refresh = await app.inject({ method: "POST", url: "/admin/auth/refresh", payload: { refreshToken: a.refreshToken } });
    expect(refresh.statusCode).toBe(401);
    const login = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@deskly.test", password: NEW_PASSWORD } });
    expect(login.statusCode).toBe(200);
  });

  it("rejects a wrong current password with 400", async () => {
    const a = await adminLogin();
    const res = await app.inject({
      method: "POST",
      url: "/admin/auth/change-password",
      headers: auth(a.accessToken),
      payload: { currentPassword: "wrong-password-123", newPassword: NEW_PASSWORD }
    });
    expect(res.statusCode).toBe(400);
  });

  it("a tenant token cannot use the admin route (separate auth systems)", async () => {
    const s = await signup("owner@pw5.test", "PW Org 5");
    const res = await app.inject({
      method: "POST",
      url: "/admin/auth/change-password",
      headers: auth(s.accessToken),
      payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("contact Deskly: /support/messages", () => {
  it("an organization member sends a message; fromEmail comes from the account, and the admin sees it with the organization", async () => {
    const s = await signup("owner@sup1.test", "Support Org 1");
    const send = await app.inject({
      method: "POST",
      url: "/support/messages",
      headers: auth(s.accessToken),
      payload: { subject: "Need more seats", body: "Can we get 10 seats on the free plan please?", fromEmail: "spoofed@evil.test" }
    });
    expect(send.statusCode).toBe(201);

    const stored = await rawDb.supportMessage.findFirstOrThrow({ where: { organizationId: s.organization.id } });
    expect(stored.fromEmail).toBe("owner@sup1.test");

    const admin = await adminLogin();
    const list = await app.inject({ method: "GET", url: "/admin/support-messages", headers: auth(admin.accessToken) });
    expect(list.statusCode).toBe(200);
    expect(list.json().messages).toHaveLength(1);
    expect(list.json().messages[0]).toMatchObject({ subject: "Need more seats", fromEmail: "owner@sup1.test", organization: { name: "Support Org 1" } });
  });

  it("an organization only sees its own messages (tenant isolation)", async () => {
    const a = await signup("owner@sup2a.test", "Support Org 2A");
    const b = await signup("owner@sup2b.test", "Support Org 2B");
    await app.inject({ method: "POST", url: "/support/messages", headers: auth(a.accessToken), payload: { subject: "Secret A", body: "Message only org A should see." } });

    const listB = await app.inject({ method: "GET", url: "/support/messages", headers: auth(b.accessToken) });
    expect(listB.json().messages).toHaveLength(0);
    const listA = await app.inject({ method: "GET", url: "/support/messages", headers: auth(a.accessToken) });
    expect(listA.json().messages).toHaveLength(1);
  });

  it("validates the body", async () => {
    const s = await signup("owner@sup3.test", "Support Org 3");
    const res = await app.inject({ method: "POST", url: "/support/messages", headers: auth(s.accessToken), payload: { subject: "x", body: "y" } });
    expect(res.statusCode).toBe(400);
  });

  it("the admin can resolve and reopen a message; the default list shows only open ones", async () => {
    const s = await signup("owner@sup4.test", "Support Org 4");
    const sent = await app.inject({ method: "POST", url: "/support/messages", headers: auth(s.accessToken), payload: { subject: "Question", body: "How do I export tickets to a file?" } });
    const id = sent.json().message.id as string;
    const admin = await adminLogin();

    const resolve = await app.inject({ method: "PATCH", url: `/admin/support-messages/${id}`, headers: auth(admin.accessToken), payload: { resolved: true } });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.json().message.resolvedAt).not.toBeNull();

    const open = await app.inject({ method: "GET", url: "/admin/support-messages", headers: auth(admin.accessToken) });
    expect(open.json().messages).toHaveLength(0);
    const resolved = await app.inject({ method: "GET", url: "/admin/support-messages?status=resolved", headers: auth(admin.accessToken) });
    expect(resolved.json().messages).toHaveLength(1);

    const reopen = await app.inject({ method: "PATCH", url: `/admin/support-messages/${id}`, headers: auth(admin.accessToken), payload: { resolved: false } });
    expect(reopen.json().message.resolvedAt).toBeNull();
  });

  it("a tenant token cannot read the admin message list", async () => {
    const s = await signup("owner@sup5.test", "Support Org 5");
    const res = await app.inject({ method: "GET", url: "/admin/support-messages", headers: auth(s.accessToken) });
    expect(res.statusCode).toBe(401);
  });
});
