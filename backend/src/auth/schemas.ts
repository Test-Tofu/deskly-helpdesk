import { z } from "zod";

// Every route body is validated against one of these before it touches any
// handler logic (feature 7: "validate input"). Fastify is wired (see
// src/app.ts) to turn a ZodError into a safe, generic 400 — never the raw
// Zod error tree, which can echo back attacker input in field paths.
export const signupSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(256)
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(256)
});

// Login accepts an optional organizationSlug to disambiguate an email that
// exists in more than one organization (docs/decisions.md #2).
export const loginRequestSchema = loginSchema.extend({
  organizationSlug: z.string().trim().toLowerCase().min(1).max(120).optional()
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1)
});

export const requestPasswordResetSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254)
});

export const confirmPasswordResetSchema = z.object({
  token: z.string().min(1),
  newPassword: z.string().min(12).max(256)
});

// Signed-in password change (Settings page). The current password is
// re-checked even though the caller holds a valid token: a stolen or
// left-open session must not be enough to take over the account.
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: z.string().min(12).max(256)
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: "New password must be different from the current one",
    path: ["newPassword"]
  });

export const adminLoginSchema = loginSchema;

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
