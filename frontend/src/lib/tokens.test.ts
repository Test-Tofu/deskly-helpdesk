import { describe, it, expect, beforeEach } from "vitest";
import { saveSession, loadSession, clearSession, saveOrganization, loadOrganization } from "./tokens.js";

describe("token storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips a saved tenant session", () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    expect(loadSession()).toEqual({ accessToken: "a", refreshToken: "b", kind: "tenant" });
  });

  it("round-trips a saved admin session", () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    expect(loadSession()).toEqual({ accessToken: "a", refreshToken: "b", kind: "admin" });
  });

  it("returns null when nothing has been saved", () => {
    expect(loadSession()).toBeNull();
  });

  it("returns null if the stored kind is missing or garbage (defensive against a corrupted localStorage)", () => {
    localStorage.setItem("deskly_access_token", "a");
    localStorage.setItem("deskly_refresh_token", "b");
    localStorage.setItem("deskly_account_kind", "something-else");
    expect(loadSession()).toBeNull();
  });

  it("clearSession removes the tokens, the account kind, and the cached organization", () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    saveOrganization({ id: "1", name: "Acme", slug: "acme" });
    clearSession();
    expect(loadSession()).toBeNull();
    expect(loadOrganization()).toBeNull();
  });

  it("round-trips the cached organization", () => {
    saveOrganization({ id: "1", name: "Acme", slug: "acme" });
    expect(loadOrganization()).toEqual({ id: "1", name: "Acme", slug: "acme" });
  });
});
