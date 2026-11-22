import { describe, it, expect } from "vitest";
import { describeError, SESSION_EXPIRED_MESSAGE } from "./errors.js";
import { ApiError as AdminApiError } from "./admin.js";
import { ApiError as TicketApiError } from "./tickets.js";

describe("describeError()", () => {
  it("reports an expired session for a 401 from either API client", () => {
    expect(describeError(new AdminApiError(401, "Invalid or expired token"), "Could not load users.")).toBe(SESSION_EXPIRED_MESSAGE);
    expect(describeError(new TicketApiError(401, "Invalid or expired token"), "x")).toBe(SESSION_EXPIRED_MESSAGE);
  });

  it("keeps the server's specific message for a 4xx other than 401", () => {
    expect(describeError(new AdminApiError(409, "That email already has a pending invite"), "fallback")).toBe("That email already has a pending invite");
    expect(describeError(new AdminApiError(404, "Organization not found"), "fallback")).toBe("Organization not found");
  });

  it("keeps the network message (status 0) so 'is the backend running?' is visible", () => {
    expect(describeError(new AdminApiError(0, "Could not reach the server. Is the backend running?"), "fallback")).toBe(
      "Could not reach the server. Is the backend running?"
    );
  });

  it("uses the fallback for a 5xx or an unknown error", () => {
    expect(describeError(new AdminApiError(500, "Something went wrong. Please try again."), "Could not load messages.")).toBe("Could not load messages.");
    expect(describeError(new Error("boom"), "Could not load messages.")).toBe("Could not load messages.");
    expect(describeError("weird", "Could not load messages.")).toBe("Could not load messages.");
  });
});
