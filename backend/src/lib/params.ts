import { z } from "zod";

/**
 * URL params are attacker-controlled input like any body (AGENTS.md rule 4).
 * Every ":id" is a uuid; anything else cannot name a row, so the routes answer
 * 404 (not 400) and reveal nothing about what exists.
 */
export const idParamSchema = z.object({ id: z.string().uuid() });

/** Opaque invite tokens: bounded length, no assumptions about the alphabet. */
export const tokenParamSchema = z.object({ token: z.string().min(1).max(200) });
