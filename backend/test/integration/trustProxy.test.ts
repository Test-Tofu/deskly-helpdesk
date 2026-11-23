import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { FastifyInstance } from "fastify";

// Behind nginx the rate limiter and lockout key on request.ip. These pin the
// two failure modes: not trusting the proxy (everyone shares one IP) and
// trusting a header the caller can forge.

const apps: FastifyInstance[] = [];

async function appWith(trustProxyHops: number): Promise<FastifyInstance> {
  const app = await buildApp({ trustProxyHops });
  app.get("/__ip", async (req) => ({ ip: req.ip }));
  await app.ready();
  apps.push(app);
  return app;
}

async function ipSeen(app: FastifyInstance, forwardedFor?: string): Promise<string> {
  const res = await app.inject({
    method: "GET",
    url: "/__ip",
    headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {}
  });
  return res.json().ip as string;
}

afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
});

describe("client IP behind a reverse proxy", () => {
  it("ignores X-Forwarded-For when no proxy is configured (cannot be forged)", async () => {
    const app = await appWith(0);
    expect(await ipSeen(app, "203.0.113.9")).toBe("127.0.0.1");
  });

  it("uses the address nginx appended when one proxy is configured", async () => {
    const app = await appWith(1);
    expect(await ipSeen(app, "203.0.113.9")).toBe("203.0.113.9");
  });

  it("with one proxy, a forged left-hand entry does not win", async () => {
    // nginx appends the real peer on the right: "<forged>, <real>".
    const app = await appWith(1);
    expect(await ipSeen(app, "1.2.3.4, 203.0.113.9")).toBe("203.0.113.9");
  });

  it("falls back to the socket address when the header is absent", async () => {
    const app = await appWith(1);
    expect(await ipSeen(app)).toBe("127.0.0.1");
  });
});
