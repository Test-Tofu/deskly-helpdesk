import { describe, it, expect } from "vitest";
import { slugify, slugifyUnique } from "../../src/lib/slug.js";

describe("slugify", () => {
  it("lowercases and dashes non-alphanumeric runs", () => {
    expect(slugify("Acme Retail, Inc.")).toBe("acme-retail-inc");
  });

  it("strips leading/trailing dashes", () => {
    expect(slugify("  !!! Weird Name !!!  ")).toBe("weird-name");
  });

  it("falls back to 'org' for an empty/unslugifiable input", () => {
    expect(slugify("!!!")).toBe("org");
  });

  it("truncates very long names", () => {
    const long = "a".repeat(200);
    expect(slugify(long).length).toBeLessThanOrEqual(60);
  });
});

describe("slugifyUnique", () => {
  it("two calls with the same name never collide", () => {
    const a = slugifyUnique("Acme Retail");
    const b = slugifyUnique("Acme Retail");
    expect(a).not.toBe(b);
    expect(a.startsWith("acme-retail-")).toBe(true);
  });
});
