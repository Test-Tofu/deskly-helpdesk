import { startOfCurrentMonth } from "../lib/time.js";

/** A reservation row that never finished (process died mid-call) stops counting after this long. */
export const IN_FLIGHT_WINDOW_MS = 60_000;

/**
 * Prisma `where` fragment for "AI drafts that count against this month's
 * limit": completed drafts, plus reservations still plausibly in flight.
 * One definition shared by the draft route (enforcement), the billing page
 * (owner's usage meter) and the admin panel (usage view), so the three can
 * never disagree about what a "used" draft is.
 */
export function countedDraftsWhere(now: Date = new Date()) {
  return {
    createdAt: { gte: startOfCurrentMonth() },
    OR: [{ succeeded: true }, { createdAt: { gt: new Date(now.getTime() - IN_FLIGHT_WINDOW_MS) } }]
  };
}
