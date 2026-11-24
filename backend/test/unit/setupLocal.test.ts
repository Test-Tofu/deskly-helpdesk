import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// scripts/lib/envFile.mjs is the pure part of `npm run setup`: it writes the
// four JWT secrets a fresh clone needs. A bug here means a first-time reader
// cannot start the app, so it is tested like any other code.

interface EnvFile {
  JWT_SECRET_NAMES: string[];
  newSecret: () => string;
  fillJwtSecrets: (text: string, generate?: () => string) => string;
  parseEnv: (text: string) => Record<string, string>;
  weakJwtSecrets: (env: Record<string, string>) => string[];
  hasReusedSecret: (env: Record<string, string>) => boolean;
}

const url = pathToFileURL(resolve(__dirname, "../../../scripts/lib/envFile.mjs")).href;
const load = () => import(/* @vite-ignore */ url) as Promise<EnvFile>;

const EXAMPLE = [
  "NODE_ENV=development",
  "# openssl rand -base64 48",
  "JWT_TENANT_ACCESS_SECRET=",
  "JWT_TENANT_REFRESH_SECRET=",
  "JWT_ADMIN_ACCESS_SECRET=",
  "JWT_ADMIN_REFRESH_SECRET=",
  "CORS_ORIGIN=http://localhost:5173",
  "GEMINI_API_KEY=",
  ""
].join("\n");

describe("fillJwtSecrets", () => {
  it("fills exactly the four empty JWT secrets, each with a different valid value", async () => {
    const { fillJwtSecrets, parseEnv, weakJwtSecrets, hasReusedSecret } = await load();
    const env = parseEnv(fillJwtSecrets(EXAMPLE));
    expect(weakJwtSecrets(env)).toEqual([]);
    expect(hasReusedSecret(env)).toBe(false);
  });

  it("leaves every other line alone, including other empty keys", async () => {
    const { fillJwtSecrets } = await load();
    const out = fillJwtSecrets(EXAMPLE).split("\n");
    expect(out).toContain("NODE_ENV=development");
    expect(out).toContain("# openssl rand -base64 48");
    expect(out).toContain("CORS_ORIGIN=http://localhost:5173");
    expect(out).toContain("GEMINI_API_KEY=");
  });

  it("never overwrites a secret that already has a value (re-running setup is safe)", async () => {
    const { fillJwtSecrets, parseEnv } = await load();
    const once = fillJwtSecrets(EXAMPLE);
    const twice = fillJwtSecrets(once);
    expect(twice).toBe(once);
    expect(parseEnv(twice).JWT_ADMIN_ACCESS_SECRET).toBe(parseEnv(once).JWT_ADMIN_ACCESS_SECRET);
  });

  it("handles Windows line endings", async () => {
    const { fillJwtSecrets, parseEnv, weakJwtSecrets } = await load();
    const env = parseEnv(fillJwtSecrets(EXAMPLE.replace(/\n/g, "\r\n")));
    expect(weakJwtSecrets(env)).toEqual([]);
  });

  it("uses the generator it is given, once per secret", async () => {
    const { fillJwtSecrets, JWT_SECRET_NAMES } = await load();
    let n = 0;
    const out = fillJwtSecrets(EXAMPLE, () => `secret-${++n}`);
    expect(n).toBe(JWT_SECRET_NAMES.length);
    expect(out).toContain("JWT_TENANT_ACCESS_SECRET=secret-1");
    expect(out).toContain("JWT_ADMIN_REFRESH_SECRET=secret-4");
  });

  it("generated secrets satisfy the backend's 32-character minimum", async () => {
    const { newSecret } = await load();
    expect(newSecret().length).toBeGreaterThanOrEqual(32);
    expect(newSecret()).not.toBe(newSecret());
  });
});

describe("parseEnv and the secret checks", () => {
  it("parses KEY=value, ignores comments and blanks, strips quotes", async () => {
    const { parseEnv } = await load();
    expect(parseEnv('# c\n\nA=1\nB="two words"\nC=\'x\'\nD=a=b\n')).toEqual({ A: "1", B: "two words", C: "x", D: "a=b" });
  });

  it("flags missing, empty and short secrets", async () => {
    const { weakJwtSecrets } = await load();
    const long = "x".repeat(40);
    expect(
      weakJwtSecrets({ JWT_TENANT_ACCESS_SECRET: long, JWT_TENANT_REFRESH_SECRET: "short", JWT_ADMIN_ACCESS_SECRET: "" })
    ).toEqual(["JWT_TENANT_REFRESH_SECRET", "JWT_ADMIN_ACCESS_SECRET", "JWT_ADMIN_REFRESH_SECRET"]);
  });

  it("detects a reused secret", async () => {
    const { hasReusedSecret } = await load();
    const same = "y".repeat(40);
    expect(hasReusedSecret({ JWT_TENANT_ACCESS_SECRET: same, JWT_TENANT_REFRESH_SECRET: same })).toBe(true);
    expect(hasReusedSecret({ JWT_TENANT_ACCESS_SECRET: same, JWT_TENANT_REFRESH_SECRET: "z".repeat(40) })).toBe(false);
  });
});
