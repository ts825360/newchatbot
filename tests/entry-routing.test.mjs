import { expect, it } from "vitest";
import nextConfig from "../next.config.mjs";

it("redirects the root to login before rendering a page", async () => {
  expect(await nextConfig.redirects?.() ?? []).toContainEqual({ source: "/", destination: "/login", permanent: false });
});

it("sets browser security headers without replacing the API attachment policy", async () => {
  const rules = await nextConfig.headers?.() ?? [];
  const site = rules.find(rule => rule.source === "/:path*")?.headers ?? [];
  expect(site).toEqual(expect.arrayContaining([
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "no-referrer" },
  ]));
  expect(site.some(header => header.key === "Content-Security-Policy")).toBe(false);
  expect(rules.some(rule => rule.source.includes("workspace") && rule.headers.some(header =>
    header.key === "Content-Security-Policy" && header.value.includes("frame-ancestors 'none'"),
  ))).toBe(true);
});
