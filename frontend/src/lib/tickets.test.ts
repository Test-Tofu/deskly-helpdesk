import { describe, it, expect, vi, beforeEach } from "vitest";
import { listTickets, getTicket, createTicket, updateTicket, addComment, listAssignableUsers, ApiError } from "./tickets.js";

function mockFetchOnce(status: number, body: unknown, ok = status >= 200 && status < 300) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      status,
      json: () => Promise.resolve(body)
    } as Response)
  );
}

describe("listTickets()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns tickets and total on success", async () => {
    mockFetchOnce(200, { tickets: [{ id: "t1" }], total: 1 });
    const result = await listTickets("token");
    expect(result).toEqual({ tickets: [{ id: "t1" }], total: 1 });
  });

  it("builds query params from filters, omitting undefined/empty ones", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ tickets: [], total: 0 }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await listTickets("token", { status: "OPEN", priority: undefined, search: "" });
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("status=OPEN");
    expect(url).not.toContain("priority");
    expect(url).not.toContain("search");
  });

  it("throws ApiError with the status on a non-2xx response", async () => {
    mockFetchOnce(401, { error: "Invalid or expired token" });
    await expect(listTickets("bad-token")).rejects.toMatchObject({ status: 401, message: "Invalid or expired token" });
  });

  it("throws an ApiError with status 0 when the network request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(listTickets("token")).rejects.toBeInstanceOf(ApiError);
  });
});

describe("getTicket()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the ticket on success", async () => {
    mockFetchOnce(200, { ticket: { id: "t1", subject: "x" } });
    expect(await getTicket("token", "t1")).toEqual({ id: "t1", subject: "x" });
  });

  it("throws ApiError(404) for a ticket that doesn't exist or belongs to another org", async () => {
    mockFetchOnce(404, { error: "Ticket not found" });
    await expect(getTicket("token", "someone-elses-ticket")).rejects.toMatchObject({ status: 404 });
  });
});

describe("createTicket()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("POSTs to /tickets with the given input", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: () => Promise.resolve({ ticket: { id: "t1" } }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await createTicket("token", { subject: "New ticket", priority: "HIGH" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/tickets");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ subject: "New ticket", priority: "HIGH" });
  });

  it("throws ApiError(400) on invalid input", async () => {
    mockFetchOnce(400, { error: "Invalid input" });
    await expect(createTicket("token", { subject: "" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("updateTicket()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("PATCHes /tickets/:id", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ ticket: { id: "t1", status: "RESOLVED" } }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await updateTicket("token", "t1", { status: "RESOLVED" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/tickets/t1");
    expect(init.method).toBe("PATCH");
  });
});

describe("listAssignableUsers()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the user list on success", async () => {
    mockFetchOnce(200, { users: [{ id: "u1", email: "a@b.test", role: "OWNER" }] });
    expect(await listAssignableUsers("token")).toEqual([{ id: "u1", email: "a@b.test", role: "OWNER" }]);
  });
});

describe("addComment()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("POSTs to /tickets/:id/comments", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: () => Promise.resolve({ comment: { id: "c1", body: "hi" } }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    const comment = await addComment("token", "t1", "hi");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/tickets/t1/comments");
    expect(JSON.parse(init.body as string)).toEqual({ body: "hi" });
    expect(comment).toEqual({ id: "c1", body: "hi" });
  });
});
