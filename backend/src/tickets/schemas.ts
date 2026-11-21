import { z } from "zod";

const ticketStatusSchema = z.enum(["OPEN", "PENDING", "RESOLVED", "CLOSED"]);
const ticketPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);

export const createTicketSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  description: z.string().trim().max(10_000).optional(),
  priority: ticketPrioritySchema.optional(),
  assigneeUserId: z.string().uuid().nullable().optional()
});

export const updateTicketSchema = z
  .object({
    subject: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(10_000).optional(),
    status: ticketStatusSchema.optional(),
    priority: ticketPrioritySchema.optional(),
    assigneeUserId: z.string().uuid().nullable().optional()
  })
  .refine((data) => Object.keys(data).length > 0, { message: "At least one field must be provided" });

export const listTicketsQuerySchema = z.object({
  status: ticketStatusSchema.optional(),
  priority: ticketPrioritySchema.optional(),
  assigneeUserId: z.string().uuid().optional(),
  // "unassigned" is a real, common Jira-board filter — not expressible as
  // a UUID, so it's a separate sentinel value rather than overloading
  // assigneeUserId with a magic string.
  unassigned: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
  // Created-at window, [from, to). The board's 2-week timeline sends both.
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().positive().max(100).default(50),
  offset: z.coerce.number().int().nonnegative().default(0)
});

export const createCommentSchema = z.object({
  body: z.string().trim().min(1).max(10_000)
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
