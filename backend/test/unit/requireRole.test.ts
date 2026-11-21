import { describe, it, expect, vi } from "vitest";
import { requireRole } from "../../src/middleware/requireRole.js";
import type { FastifyReply, FastifyRequest } from "fastify";

function fakeReply() {
  const reply = { code: vi.fn(() => reply), send: vi.fn(() => reply) } as unknown as FastifyReply;
  return reply;
}

describe("requireRole", () => {
  it("rejects with 401 when there is no authenticated tenant user", async () => {
    const guard = requireRole("OWNER");
    const reply = fakeReply();
    await guard({ tenantUser: undefined } as FastifyRequest, reply);
    expect(reply.code).toHaveBeenCalledWith(401);
  });

  it("rejects AGENT from an OWNER/ADMIN-only action with 403", async () => {
    const guard = requireRole("OWNER", "ADMIN");
    const reply = fakeReply();
    await guard({ tenantUser: { id: "u1", organizationId: "o1", role: "AGENT" } } as FastifyRequest, reply);
    expect(reply.code).toHaveBeenCalledWith(403);
  });

  it("allows OWNER through an OWNER/ADMIN-only action", async () => {
    const guard = requireRole("OWNER", "ADMIN");
    const reply = fakeReply();
    await guard({ tenantUser: { id: "u1", organizationId: "o1", role: "OWNER" } } as FastifyRequest, reply);
    expect(reply.code).not.toHaveBeenCalled();
    expect(reply.send).not.toHaveBeenCalled();
  });

  it("allows ADMIN through an OWNER/ADMIN-only action", async () => {
    const guard = requireRole("OWNER", "ADMIN");
    const reply = fakeReply();
    await guard({ tenantUser: { id: "u1", organizationId: "o1", role: "ADMIN" } } as FastifyRequest, reply);
    expect(reply.code).not.toHaveBeenCalled();
  });
});
