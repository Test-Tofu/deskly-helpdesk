import { describe, it, expect, beforeEach } from "vitest";
import { saveSession, loadSession, clearSession, saveOrganization, loadOrganization } from "./tokens.js";

describe("token storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips a saved session", () => {
    saveSession({ accessToken: "a", refreshToken: "b" });
    expect(loadSession()).toEqual({ accessToken: "a", refreshToken: "b" });
  });

  it("returns null when nothing has been saved", () => {
    expect(loadSession()).toBeNull();
  });

  it("clearSession removes both tokens and the cached organization", () => {
    saveSession({ accessToken: "a", refreshToken: "b" });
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
