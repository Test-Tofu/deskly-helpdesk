import type { Prisma } from "@prisma/client";
import { rawDb } from "../db.js";
import { logger, redactSensitive } from "./logger.js";

/**
 * Writes to AuditLog (what the admin panel's "recent errors" view reads,
 * definition-of-done.md #18) AND to the structured logger in the same
 * call, so there is one function to call from a route/error handler
 * instead of two call sites that can drift apart.
 */
export async function recordEvent(params: {
  level: "info" | "warn" | "error";
  message: string;
  organizationId?: string | null;
  context?: Record<string, unknown>;
}): Promise<void> {
  const context = params.context ? (redactSensitive(params.context) as Record<string, unknown>) : undefined;

  logger[params.level]({ organizationId: params.organizationId, context }, params.message);

  try {
    await rawDb.auditLog.create({
      data: {
        level: params.level,
        message: params.message,
        organizationId: params.organizationId ?? null,
        context: (context as Prisma.InputJsonValue | undefined) ?? undefined
      }
    });
  } catch (err) {
    // Never let audit-log persistence itself crash the request that
    // triggered it — log the failure and move on.
    logger.error({ err }, "Failed to persist audit log entry");
  }
}
