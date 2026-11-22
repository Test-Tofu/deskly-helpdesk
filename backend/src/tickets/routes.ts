import type { FastifyInstance } from "fastify";
import { forOrg, findOwnedOrNull, rawDb } from "../db.js";
import { authenticate } from "../middleware/authenticate.js";
import { createTicketSchema, updateTicketSchema, listTicketsQuerySchema, createCommentSchema } from "./schemas.js";
import { recordEvent } from "../lib/auditLog.js";
import { idParamSchema } from "../lib/params.js";
import type { Ticket } from "@prisma/client";

const USER_SUMMARY_SELECT = { id: true, email: true, role: true } as const;

/**
 * Every route here is tenant-scoped via forOrg(req.tenantUser.organizationId)
 * and every by-id lookup goes through findOwnedOrNull — the ticket id in a
 * URL param is attacker-controlled and may name a row in a different
 * organization entirely (feature 2 / AGENTS.md rule #2). No role gating:
 * owner, admin, and agent can all create/view/update tickets and comment —
 * the feature list only restricts invites and billing to owner/admin.
 */
export async function registerTicketRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", authenticate);

  // --- Assignable users -----------------------------------------------------
  // Scoped narrowly to "who can a ticket be assigned to" rather than a
  // general-purpose /users listing endpoint — there's no team/members page
  // yet to justify a broader surface, and this is the one place today that
  // needs any list of an org's teammates at all.
  app.get("/tickets/assignable-users", async (req, reply) => {
    const { organizationId } = req.tenantUser!;
    const users = await forOrg(organizationId).user.findMany({
      select: USER_SUMMARY_SELECT,
      orderBy: { email: "asc" }
    });
    return reply.send({ users });
  });

  // --- Create -------------------------------------------------------------
  app.post("/tickets", async (req, reply) => {
    const parsed = createTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    const { organizationId, id: userId } = req.tenantUser!;
    const db = forOrg(organizationId);

    if (parsed.data.assigneeUserId) {
      const assignee = await findOwnedOrNull(db, "user", organizationId, parsed.data.assigneeUserId);
      if (!assignee) {
        return reply.code(400).send({ error: "assigneeUserId does not belong to this organization" });
      }
    }

    const ticket = await db.ticket.create({
      data: {
        // organizationId here is for TypeScript's benefit only — Prisma's
        // required-field type for `create` doesn't know forOrg()'s runtime
        // extension injects/clobbers it, so the type checker demands it
        // explicitly. The VALUE never matters: the extension always wins.
        organizationId,
        subject: parsed.data.subject,
        description: parsed.data.description ?? "",
        priority: parsed.data.priority ?? "MEDIUM",
        createdByUserId: userId,
        assignedToUserId: parsed.data.assigneeUserId ?? null
      },
      include: { createdBy: { select: USER_SUMMARY_SELECT }, assignedTo: { select: USER_SUMMARY_SELECT } }
    });

    return reply.code(201).send({ ticket: { ...ticket, commentCount: 0 } });
  });

  // --- List -----------------------------------------------------------------
  app.get("/tickets", async (req, reply) => {
    const parsed = listTicketsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid query", details: parsed.error.flatten().fieldErrors });
    }
    const { organizationId } = req.tenantUser!;
    const { status, priority, assigneeUserId, unassigned, search, from, to, limit, offset } = parsed.data;
    const db = forOrg(organizationId);

    const where = {
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
      ...(unassigned ? { assignedToUserId: null } : assigneeUserId ? { assignedToUserId: assigneeUserId } : {}),
      ...(search ? { subject: { contains: search, mode: "insensitive" as const } } : {})
    };

    const [tickets, total] = await Promise.all([
      db.ticket.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          createdBy: { select: USER_SUMMARY_SELECT },
          assignedTo: { select: USER_SUMMARY_SELECT },
          _count: { select: { comments: true } }
        }
      }),
      db.ticket.count({ where })
    ]);

    return reply.send({
      tickets: tickets.map(({ _count, ...ticket }) => ({ ...ticket, commentCount: _count.comments })),
      total,
      limit,
      offset
    });
  });

  // --- Detail (+ comments) --------------------------------------------------
  app.get("/tickets/:id", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const { organizationId } = req.tenantUser!;
    const db = forOrg(organizationId);

    const ticket = await db.ticket.findFirst({
      where: { id, organizationId },
      include: {
        createdBy: { select: USER_SUMMARY_SELECT },
        assignedTo: { select: USER_SUMMARY_SELECT },
        comments: {
          orderBy: { createdAt: "asc" },
          include: { author: { select: USER_SUMMARY_SELECT } }
        }
      }
    });

    if (!ticket) {
      return reply.code(404).send({ error: "Ticket not found" });
    }

    return reply.send({ ticket });
  });

  // --- Update ---------------------------------------------------------------
  app.patch("/tickets/:id", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const parsed = updateTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    const { organizationId } = req.tenantUser!;
    const db = forOrg(organizationId);

    const existing = await findOwnedOrNull<Ticket>(db, "ticket", organizationId, id);
    if (!existing) {
      return reply.code(404).send({ error: "Ticket not found" });
    }

    if (parsed.data.assigneeUserId) {
      const assignee = await findOwnedOrNull(db, "user", organizationId, parsed.data.assigneeUserId);
      if (!assignee) {
        return reply.code(400).send({ error: "assigneeUserId does not belong to this organization" });
      }
    }

    const { assigneeUserId, ...rest } = parsed.data;
    const ticket = await db.ticket.update({
      where: { id },
      data: {
        ...rest,
        ...(assigneeUserId !== undefined ? { assignedToUserId: assigneeUserId } : {})
      },
      include: { createdBy: { select: USER_SUMMARY_SELECT }, assignedTo: { select: USER_SUMMARY_SELECT } }
    });

    if (parsed.data.status && parsed.data.status !== existing.status) {
      await recordEvent({
        level: "info",
        message: `Ticket status changed: ${existing.status} -> ${parsed.data.status}`,
        organizationId
      });
    }

    return reply.send({ ticket });
  });

  // --- Comments --------------------------------------------------------------
  app.post("/tickets/:id/comments", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const parsed = createCommentSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    const { organizationId, id: userId } = req.tenantUser!;
    const db = forOrg(organizationId);

    // Comment has no organizationId column of its own (it hangs off
    // Ticket — see prisma/schema.prisma), so its tenancy check IS this
    // lookup: a comment can only ever be attached to a ticket that just
    // proved it belongs to this organization. rawDb below is then safe
    // to use for the actual write, because ticketId is now a trusted
    // value, not an attacker-controlled one.
    const ticket = await findOwnedOrNull(db, "ticket", organizationId, id);
    if (!ticket) {
      return reply.code(404).send({ error: "Ticket not found" });
    }

    const comment = await rawDb.comment.create({
      data: { ticketId: id, authorUserId: userId, body: parsed.data.body },
      include: { author: { select: USER_SUMMARY_SELECT } }
    });

    // A new comment is activity — bump the ticket's updatedAt so it
    // resurfaces in a "most recently active" sort, matching Jira's
    // behavior of a comment counting as ticket activity.
    await db.ticket.update({ where: { id }, data: { updatedAt: new Date() } });

    return reply.code(201).send({ comment });
  });
}
