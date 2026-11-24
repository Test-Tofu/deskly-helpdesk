#!/usr/bin/env node
// One command to get a fresh clone ready to run:   npm run setup
//
//   1. creates .env, backend/.env, frontend/.env from the examples (only the
//      ones that are missing, never overwriting) with four distinct, freshly
//      generated JWT secrets
//   2. starts Postgres in Docker and waits until it is healthy
//   3. applies the database migrations
//   4. seeds the demo organizations and the platform admin (only on an empty database)
//
// Then start the app with:   npm run dev
//
// SKIP_DOCKER=1 skips step 2 (use your own Postgres: set DATABASE_URL in backend/.env).
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fillJwtSecrets, hasReusedSecret, parseEnv, weakJwtSecrets } from "./lib/envFile.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const step = (msg) => console.log(`\n==> ${msg}`);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: isWindows, ...options });
  if (result.status !== 0) {
    console.error(`\nFailed: ${command} ${args.join(" ")}`);
    process.exit(result.status ?? 1);
  }
}

function ensureEnvFile(target, example) {
  const targetPath = join(root, target);
  if (existsSync(targetPath)) {
    console.log(`${target}: already exists, left as is`);
    return;
  }
  copyFileSync(join(root, example), targetPath);
  console.log(`${target}: created from ${example}`);
}

step("Env files");
ensureEnvFile(".env", ".env.example");
ensureEnvFile("frontend/.env", "frontend/.env.example");
ensureEnvFile("backend/.env", "backend/.env.example");

const backendEnvPath = join(root, "backend/.env");
const filled = fillJwtSecrets(readFileSync(backendEnvPath, "utf8"));
writeFileSync(backendEnvPath, filled);
const backendEnv = parseEnv(filled);
const weak = weakJwtSecrets(backendEnv);
if (weak.length > 0 || hasReusedSecret(backendEnv)) {
  console.error(
    `backend/.env needs four distinct JWT secrets of 32+ characters (openssl rand -base64 48). Problem: ${
      weak.length > 0 ? weak.join(", ") : "a secret is reused"
    }`
  );
  process.exit(1);
}
console.log("backend/.env: four distinct JWT secrets in place");

if (process.env.SKIP_DOCKER === "1") {
  step("Postgres: skipped (SKIP_DOCKER=1), using DATABASE_URL from backend/.env");
} else {
  step("Postgres in Docker (waiting until healthy)");
  run("docker", ["compose", "up", "-d", "--wait", "postgres"]);
}

// Child processes get the database URL explicitly: the scripts below run from
// different working directories, and the app itself reads backend/.env.
const env = { ...process.env, DATABASE_URL: backendEnv.DATABASE_URL ?? process.env.DATABASE_URL ?? "" };

step("Database migrations");
run("npm", ["run", "prisma:migrate:deploy", "--workspace", "backend"], { env });
run("npm", ["run", "prisma:generate", "--workspace", "backend"], { env });

step("Demo data (only on an empty database)");
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const admins = await db.platformAdmin.count();
await db.$disconnect();
if (admins > 0) {
  console.log("Already seeded (a platform admin exists), skipping.");
} else {
  run("npm", ["run", "prisma:seed", "--workspace", "backend"], { env });
}

console.log(`
Ready. Start the app (API on :4000, web on :5173):

    npm run dev

Demo logins (also printed by the seed step):
    customer  owner@acme-demo.test   DemoOwnerPass!2024      (Free plan)
    customer  agent@acme-demo.test   DemoAgentPass!2024      (agent: owner actions are refused)
    customer  owner@globex-demo.test DemoOwnerPass!2024      (Pro plan)
    admin     http://localhost:5173/admin/login   admin@deskly.dev   DesklyAdminDemo!2024
`);
