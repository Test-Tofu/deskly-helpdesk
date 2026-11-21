import crypto from "node:crypto";

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "org";
}

/** Appends a short random suffix so two orgs named identically don't collide. */
export function slugifyUnique(input: string): string {
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${slugify(input)}-${suffix}`;
}
