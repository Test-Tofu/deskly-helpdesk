import { describe, it, expect } from "vitest";
import { createTicketSchema, updateTicketSchema, listTicketsQuerySchema, createCommentSchema } from "../../src/tickets/schemas.js";

describe("createTicketSchema", () => {
  it("accepts a bare subject", () => {
    expect(createTicketSchema.safeParse({ subject: "Something broke" }).success).toBe(true);
  });

  it("rejects an empty subject", () => {
    expect(createTicketSchema.safeParse({ subject: "" }).success).toBe(false);
  });

  it("rejects a subject over 200 chars", () => {
    expect(createTicketSchema.safeParse({ subject: "a".repeat(201) }).success).toBe(false);
  });

  it("rejects an invalid priority", () => {
    expect(createTicketSchema.safeParse({ subject: "x", priority: "CRITICAL" }).success).toBe(false);
  });

  it("accepts a null assigneeUserId (explicitly unassigned)", () => {
    expect(createTicketSchema.safeParse({ subject: "x", assigneeUserId: null }).success).toBe(true);
  });

  it("rejects a non-uuid assigneeUserId", () => {
    expect(createTicketSchema.safeParse({ subject: "x", assigneeUserId: "not-a-uuid" }).success).toBe(false);
  });
});

describe("updateTicketSchema", () => {
  it("rejects an empty update (nothing to change)", () => {
    expect(updateTicketSchema.safeParse({}).success).toBe(false);
  });

  it("accepts a single-field update", () => {
    expect(updateTicketSchema.safeParse({ status: "RESOLVED" }).success).toBe(true);
  });

  it("rejects an invalid status", () => {
    expect(updateTicketSchema.safeParse({ status: "DONE" }).success).toBe(false);
  });
});

describe("listTicketsQuerySchema", () => {
  it("defaults limit to 50 and offset to 0", () => {
    const parsed = listTicketsQuerySchema.parse({});
    expect(parsed).toMatchObject({ limit: 50, offset: 0 });
  });

  it("coerces string query params (as Fastify delivers them) to the right types", () => {
    const parsed = listTicketsQuerySchema.parse({ limit: "10", offset: "5", unassigned: "true" });
    expect(parsed).toMatchObject({ limit: 10, offset: 5, unassigned: true });
  });

  it("caps limit at 100", () => {
    expect(listTicketsQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
  });
});

describe("createCommentSchema", () => {
  it("rejects an empty body", () => {
    expect(createCommentSchema.safeParse({ body: "" }).success).toBe(false);
  });

  it("rejects a body over 10,000 chars", () => {
    expect(createCommentSchema.safeParse({ body: "a".repeat(10_001) }).success).toBe(false);
  });

  it("accepts a normal comment", () => {
    expect(createCommentSchema.safeParse({ body: "Looking into this now." }).success).toBe(true);
  });
});
