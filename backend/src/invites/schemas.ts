import { z } from "zod";

// A tenant owner's invite always grants AGENT — OWNER is the org's highest
// role (decision #11) and is never self-service; only the platform admin
// can grant it (backend/src/admin/routes.ts). No `role` field to pick from
// here, since there is nothing else for an owner to offer.
export const createInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254)
});

export const acceptInviteSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(12).max(256)
});

export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
