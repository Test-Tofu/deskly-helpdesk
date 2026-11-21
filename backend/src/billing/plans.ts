// Feature list item 5: "A free plan (50 AI drafts per month, 3 seats) and
// a pro plan (1,000 drafts per month, 25 seats)." FREE's values are also
// Organization's schema defaults (prisma/schema.prisma) — duplicated here,
// not imported from there, because a schema default is what a brand new
// row gets, not a named constant other code can reference when restoring
// a downgraded org back to exactly those numbers.
export const PLAN_LIMITS = {
  FREE: { seatLimit: 3, aiDraftLimit: 50 },
  PRO: { seatLimit: 25, aiDraftLimit: 1000 }
} as const;
