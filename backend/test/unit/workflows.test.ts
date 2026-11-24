import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { load } from "js-yaml";

// Two real CI failures, pinned. (1) ci.yml was invalid YAML (an unquoted
// `echo "...: ..."` value contains ": "), so GitHub refused the whole file and
// no check ever ran. (2) The backend job never generated the Prisma client, so
// typecheck and every integration test failed on a clean machine.

interface Step {
  name?: string;
  run?: string;
  uses?: string;
}
interface Job {
  needs?: string[];
  steps: Step[];
}
interface Workflow {
  jobs: Record<string, Job>;
}

const file = resolve(__dirname, "../../../.github/workflows/ci.yml");
const workflow = load(readFileSync(file, "utf8")) as Workflow;

function job(name: string): Job {
  const found = workflow.jobs[name];
  if (!found) throw new Error(`ci.yml has no job "${name}"`);
  return found;
}

describe(".github/workflows/ci.yml", () => {
  it("is valid YAML with the four jobs", () => {
    expect(Object.keys(workflow.jobs)).toEqual(["backend", "frontend", "deploy-backend", "deploy-frontend"]);
  });

  it("generates the Prisma client before lint, typecheck and tests", () => {
    const runs = job("backend").steps.map((s) => s.run ?? "");
    const generate = runs.findIndex((r) => r.includes("prisma:generate"));
    const firstUse = runs.findIndex((r) => /\b(lint|typecheck|test:unit|test:integration)\b/.test(r));
    expect(generate).toBeGreaterThanOrEqual(0);
    expect(generate).toBeLessThan(firstUse);
  });

  it("deploys only after both check jobs, and the frontend only after the backend", () => {
    expect(job("deploy-backend").needs).toEqual(["backend", "frontend"]);
    expect(job("deploy-frontend").needs).toEqual(["deploy-backend"]);
  });

  it("deploys the droplet through the repo's script, with APP_DIR passed explicitly", () => {
    const deploy = job("deploy-backend").steps.find((s) => s.name === "Deploy over SSH");
    expect(deploy?.run).toContain("scripts/deploy-backend.sh");
    expect(deploy?.run).toContain("APP_DIR=");
    expect(deploy?.run).toContain("StrictHostKeyChecking=yes");
  });
});
