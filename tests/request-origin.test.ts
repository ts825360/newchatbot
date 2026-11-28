import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { assertSameOrigin } from "../lib/server/http";

const site = "https://events.example.test";
const callback = "/api/integrations/google/callback";
afterEach(() => vi.unstubAllEnvs());

function configure(origins = site) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("CHURCH_ALLOWED_ORIGINS", origins);
}
const request = (host: string, path = "/api/data", headers?: HeadersInit, method = "GET") =>
  new NextRequest(new URL(path, "http://127.0.0.1:3000"), { method, headers: { host, ...headers } });

it("fails closed in production for absent or invalid allowlists", () => {
  for (const value of [undefined, "", "https://*.example.test", "https://events.example.test/a", "http://events.example.test"]) {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CHURCH_ALLOWED_ORIGINS", value);
    expect(proxy(request("events.example.test")).status).toBe(503);
  }
  configure("http://localhost:3020");
  vi.stubEnv("CHURCH_REQUIRE_HTTPS", "1");
  expect(proxy(request("localhost:3020")).status).toBe(503);
});

it("rejects unapproved or ambiguous Host values before routing", () => {
  configure();
  expect(proxy(request("unlisted.example.test", "/", { "x-forwarded-host": "events.example.test" })).status).toBe(421);
  expect(proxy(request("events.example.test, unlisted.example.test")).status).toBe(421);
  expect(proxy(new NextRequest(site)).status).toBe(421);
});

it("checks the configured origin's scheme and authority independently of forwarded headers", () => {
  configure(site + ",https://other.example.test");
  const forged = { "x-forwarded-host": "unlisted.example.test", "x-forwarded-proto": "http", "x-forwarded-port": "88", forwarded: "host=unlisted.example.test" };
  expect(proxy(request("events.example.test", "/api/chat", { origin: site, ...forged }, "POST")).status).toBe(200);
  for (const origin of ["http://events.example.test", "https://other.example.test", "null"]) {
    const r = request("events.example.test", "/api/chat", { origin, ...forged }, "POST");
    expect(proxy(r).status).toBe(403);
    expect(() => assertSameOrigin(r)).toThrow();
  }
  const sanitized = proxy(request("events.example.test", "/api/chat", { origin: site, ...forged }, "POST"));
  expect(sanitized.headers.get("x-middleware-request-x-forwarded-host")).toBe("events.example.test");
  expect(sanitized.headers.get("x-middleware-request-x-forwarded-proto")).toBe("https");
  expect(sanitized.headers.get("x-middleware-request-forwarded")).toBeNull();
  const root = proxy(request("events.example.test", "/", forged));
  expect(root.status).toBe(307);
  expect(root.headers.get("location")).toBe(site + "/login");
});

it("isolates the loopback deployment ports and preserves the OAuth navigation and root redirect", () => {
  configure("http://localhost:3025,http://127.0.0.1:3025");
  expect(proxy(request("localhost:3020")).status).toBe(421);
  expect(proxy(request("localhost:3025", "/")).headers.get("location")).toBe("http://localhost:3025/login");
  expect(proxy(request("127.0.0.1:3025", "/api/auth/session")).status).toBe(200);
  expect(proxy(request("localhost:3025", callback, { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" })).status).toBe(200);
  expect(proxy(request("localhost:3025", "/api/chat", { "sec-fetch-site": "cross-site" }, "POST")).status).toBe(403);
});
