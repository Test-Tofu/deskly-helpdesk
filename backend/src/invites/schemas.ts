import { z } from "zod";

// Invitable roles, deliberately excluding OWNER — an organization gets its
// one OWNER at signup (backend/src/auth/routes.ts); invites only ever grant
// ADMIN or AGENT. Who may invite which of those two is enforced in
// src/invites/routes.ts (OWNER can invite either, ADMIN can only invite
// AGENT), not in this schema, since it depends on the caller's own role.
export const createInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.enum(["ADMIN", "AGENT"])
});

export const acceptInviteSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(12).max(256)
});

export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
