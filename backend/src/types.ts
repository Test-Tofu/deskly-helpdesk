import type { OrgRole } from "@prisma/client";

declare module "fastify" {
  interface FastifyRequest {
    tenantUser?: {
      id: string;
      organizationId: string;
      role: OrgRole;
    };
    platformAdmin?: {
      id: string;
    };
  }
}
