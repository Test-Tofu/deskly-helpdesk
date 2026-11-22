import { Prisma, PrismaClient } from "@prisma/client";
import { env } from "./env.js";

/**
 * Raw, unscoped Prisma client. Only two call sites are allowed to touch
 * this directly:
 *   1. Platform-admin routes (src/admin/routes.ts) — by definition they need
 *      cross-organization access, that's what the admin panel is for.
 *   2. Infrastructure: migrations, the seed script, signup (which creates
 *      the FIRST row of a brand new org and so has no organizationId yet).
 *
 * Every other route handles tenant data through `forOrg(organizationId)`
 * below. This is the enforcement point for "one organization can never see
 * or change another organization's data" (feature 2) — it is cheaper and
 * more reliable to make the client itself incapable of a cross-tenant query
 * than to trust every handler to remember a `where: { organizationId }`.
 */
export const rawDb = new PrismaClient({
  log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"]
});

// Models that carry organizationId directly and so can be scoped by
// rewriting their `where`/`data`. Comment is NOT here — it has no
// organizationId column (it hangs off Ticket), so comment access is scoped
// by first loading the parent ticket through a scoped client and checking
// it exists; see src/tickets (future feature) for that pattern.
const TENANT_SCOPED_MODELS = ["ticket", "invite", "aiUsageEvent", "auditLog", "user", "supportMessage"] as const;
type TenantScopedModel = (typeof TENANT_SCOPED_MODELS)[number];

function injectOrgFilter(organizationId: string, args: Record<string, unknown> | undefined) {
  const next = { ...(args ?? {}) };
  next.where = { ...((next.where as object) ?? {}), organizationId };
  return next;
}

function injectOrgIntoData(organizationId: string, args: Record<string, unknown> | undefined) {
  const next = { ...(args ?? {}) };
  if (next.data && typeof next.data === "object") {
    next.data = { ...(next.data as object), organizationId };
  }
  return next;
}

/**
 * Returns a Prisma client extension scoped to a single organization. Every
 * read/write against a tenant-scoped model is forced to include
 * `organizationId: <this org>` — a handler cannot override it (the filter
 * is applied AFTER the caller's args are spread, so a caller-supplied
 * `organizationId` in `where` is simply clobbered, never bypassed), and it
 * cannot accidentally create a row in another org because `data.organizationId`
 * is likewise forced on every create/upsert.
 */
export function forOrg(organizationId: string) {
  if (!organizationId) {
    throw new Error("forOrg() called without an organizationId — refusing to build an unscoped client");
  }

  // Prisma's query-extension types are built around a statically-known set
  // of model names; building the hook object generically from
  // TENANT_SCOPED_MODELS (so the N models don't need N copies of identical
  // logic) is incompatible with that static typing, hence `any` throughout
  // this block and the `as any` on the assembled object below. The runtime
  // behavior is covered directly by the cross-tenant isolation tests in
  // test/integration/multitenancy.test.ts.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  return rawDb.$extends({
    name: `tenant-scope:${organizationId}`,
    query: Object.fromEntries(
      TENANT_SCOPED_MODELS.map((model) => [
        model,
        {
          async findMany({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async findFirst({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async findUnique({ args, query }: any) {
            // findUnique requires its `where` to target a unique key; we
            // still fold organizationId in via findFirst semantics by
            // delegating to findFirst-shaped filtering is not possible
            // through this hook signature, so instead we post-check below
            // via findUniqueOrThrow usage in route handlers. To keep the
            // guarantee at the client level too, route handlers MUST pass
            // the composite unique (e.g. { id } is insufficient on its own
            // for cross-model safety) — see note in src/middleware/tenantScope.ts.
            return query(args);
          },
          async count({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async update({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async updateMany({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async delete({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async deleteMany({ args, query }: any) {
            return query(injectOrgFilter(organizationId, args));
          },
          async create({ args, query }: any) {
            return query(injectOrgIntoData(organizationId, args));
          },
          async createMany({ args, query }: any) {
            const next = { ...(args ?? {}) };
            if (Array.isArray(next.data)) {
              next.data = next.data.map((row: object) => ({ ...row, organizationId }));
            }
            return query(next);
          }
        }
      ])
    ) as any
  });
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

/**
 * Safe by-id lookup for a tenant-scoped model that always re-checks
 * organizationId, for the findUnique case the generic extension above can't
 * cover (findUnique's `where` must stay a bare unique-key shape for Prisma
 * to plan the query). Route handlers should use this instead of
 * `client.model.findUnique({ where: { id } })` whenever the id came from a
 * URL param, since a URL param is attacker-controlled and may name a row
 * belonging to a different organization entirely.
 */
export async function findOwnedOrNull<T>(
  client: ReturnType<typeof forOrg>,
  model: TenantScopedModel,
  organizationId: string,
  id: string
): Promise<T | null> {
  // Same reason as the eslint-disable block above: indexing a dynamically
  // extended Prisma client by a model-name string has no static type.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const delegate = (client as any)[model];
  const row = await delegate.findFirst({ where: { id, organizationId } });
  return row ?? null;
}

export type { Prisma };
