import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth/password.js";
import { slugifyUnique } from "../src/lib/slug.js";

const db = new PrismaClient();

// Definition-of-done.md asks us to "seed a little demo data (an organization
// with a few tickets and a free and a pro example)" and to send a platform
// admin login. This script is idempotent-ish (safe to rerun against a fresh
// db:test or dev db) and is the one documented way to get a working demo.
async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@deskly.dev";
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? "DesklyAdminDemo!2024";

  const admin = await db.platformAdmin.upsert({
    where: { email: adminEmail },
    update: {},
    create: { email: adminEmail, passwordHash: await hashPassword(adminPassword) }
  });
  console.log(`Platform admin ready: ${admin.email} / ${adminPassword}`);

  const freeOrg = await db.organization.create({
    data: {
      name: "Acme Retail (Free plan demo)",
      slug: slugifyUnique("acme-retail"),
      plan: "FREE",
      seatLimit: 3,
      aiDraftLimit: 50
    }
  });
  const freeOwner = await db.user.create({
    data: {
      organizationId: freeOrg.id,
      email: "owner@acme-demo.test",
      passwordHash: await hashPassword("DemoOwnerPass!2024"),
      role: "OWNER"
    }
  });
  const freeAgent = await db.user.create({
    data: {
      organizationId: freeOrg.id,
      email: "agent@acme-demo.test",
      passwordHash: await hashPassword("DemoAgentPass!2024"),
      role: "AGENT"
    }
  });

  const proOrg = await db.organization.create({
    data: {
      name: "Globex Logistics (Pro plan demo)",
      slug: slugifyUnique("globex-logistics"),
      plan: "PRO",
      seatLimit: 25,
      aiDraftLimit: 1000,
      subscriptionStatus: "ACTIVE"
    }
  });
  const proOwner = await db.user.create({
    data: {
      organizationId: proOrg.id,
      email: "owner@globex-demo.test",
      passwordHash: await hashPassword("DemoOwnerPass!2024"),
      role: "OWNER"
    }
  });

  // A spread of statuses/priorities/assignees (including one unassigned,
  // one agent-created, one with comments) so the ticket board looks like
  // a real one immediately, not four identical rows.
  await db.ticket.createMany({
    data: [
      {
        organizationId: freeOrg.id,
        subject: "Order #1021 never arrived",
        description: "Customer says tracking has shown no movement for 9 days.",
        status: "OPEN",
        priority: "HIGH",
        createdByUserId: freeAgent.id,
        assignedToUserId: freeAgent.id
      },
      {
        organizationId: freeOrg.id,
        subject: "Refund request for damaged item",
        description: "Item arrived cracked. Photos attached in the original email.",
        status: "PENDING",
        priority: "MEDIUM",
        createdByUserId: freeOwner.id,
        assignedToUserId: null
      },
      {
        organizationId: proOrg.id,
        subject: "API integration question",
        description: "Customer is asking how webhook retries are backed off.",
        status: "OPEN",
        priority: "LOW",
        createdByUserId: proOwner.id,
        assignedToUserId: proOwner.id
      },
      {
        organizationId: proOrg.id,
        subject: "Billing discrepancy on invoice #88",
        description: "Charged for 30 seats, contract says 25.",
        status: "RESOLVED",
        priority: "URGENT",
        createdByUserId: proOwner.id,
        assignedToUserId: proOwner.id
      }
    ]
  });

  const refundTicket = await db.ticket.findFirstOrThrow({ where: { subject: "Refund request for damaged item" } });
  await db.comment.createMany({
    data: [
      { ticketId: refundTicket.id, authorUserId: freeOwner.id, body: "Approved — processing the refund today." },
      { ticketId: refundTicket.id, authorUserId: freeAgent.id, body: "Refund issued, confirmation emailed to the customer." }
    ]
  });

  console.log("Seed complete:");
  console.log(`  Free org:  ${freeOrg.name} (slug: ${freeOrg.slug}) — owner@acme-demo.test / DemoOwnerPass!2024`);
  console.log(`  Pro org:   ${proOrg.name} (slug: ${proOrg.slug}) — owner@globex-demo.test / DemoOwnerPass!2024`);
  console.log(`  Admin:     ${adminEmail} / ${adminPassword}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
