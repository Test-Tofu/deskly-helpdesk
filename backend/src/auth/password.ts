import argon2 from "argon2";
import crypto from "node:crypto";

// Argon2id: the OWASP-recommended default for new password hashing (memory-
// hard, resists GPU/ASIC cracking better than bcrypt at equivalent settings).
const HASH_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456, // ~19 MiB, OWASP's current minimum recommendation
  timeCost: 2,
  parallelism: 1
};

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, HASH_OPTIONS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    // argon2.verify throws on a malformed hash rather than returning false.
    // Treat that identically to "wrong password" — never let a hash-format
    // error bubble up and distinguish "this account is broken" from "wrong
    // password" to an attacker.
    return false;
  }
}

/**
 * One-way token for password resets / invite links: a random secret is
 * handed to the user (in the URL), and only its SHA-256 hash is stored in
 * the database. A DB read (or leak) therefore cannot be used to forge a
 * valid reset link — same rationale as the refresh-token hashing in
 * prisma/schema.prisma.
 */
export function generateOpaqueToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  return { token, tokenHash };
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
