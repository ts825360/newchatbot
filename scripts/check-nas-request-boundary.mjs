import assert from "node:assert/strict";
import { request } from "node:http";

const checks = ["x-frame-options", "x-content-type-options", "referrer-policy", "content-security-policy", "x-powered-by"];
const local = "127.0.0.1:3000";
const publicHost = "events.example.test";
function send(path, { method = "GET", host = local, origin, extra } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1", port: 3000, path, method, headers: {
        host, ...(origin && { origin }), ...extra,
      }, timeout: 5000,
    }, res => {
      res.resume();
      res.on("end", () => resolve(res));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Boundary check timed out")));
    req.on("error", reject);
    req.end();
  });
}

if (process.argv.includes("--missing-config")) {
  const reply = await send("/login", { host: publicHost });
  assert.equal(reply.statusCode, 503, "production must reject requests without a configured origin");
  console.log(JSON.stringify({ label: "configuration missing", status: reply.statusCode }));
  process.exit(0);
}

const action = "/api/auth/login";
const callback = "/api/integrations/google/callback";
const cases = [
  ["allowed local host", "/login", {}, 200],
  ["allowed reverse proxy authority", "/login", { host: publicHost }, 200],
  ["local root redirects to its own login", "/", { location: `http://${local}/login` }, 307],
  ["public root redirects to the configured HTTPS login", "/", {
    host: publicHost, extra: { "x-forwarded-host": "unlisted.example.test" }, location: `https://${publicHost}/login`,
  }, 307],
  ["unknown host rejected before root redirect", "/", { host: "unlisted.example.test" }, 421],
  ["unknown host does not gain access from forwarding metadata", "/api/auth/session",
    { host: "unlisted.example.test", extra: { "x-forwarded-host": publicHost } }, 421],
  ["normal origin reaches the auth handler", action, { method: "POST", host: publicHost, origin: `https://${publicHost}` }, 415],
  ["unapproved origin cannot reach the auth handler", action, { method: "POST", host: publicHost, origin: "https://unlisted.example.test" }, 403],
  ["forwarding metadata does not override the approved scheme", action,
    { method: "POST", host: publicHost, origin: `http://${publicHost}`, extra: { "x-forwarded-proto": "http" } }, 403],
  ["OAuth browser navigation reaches session validation without a provider call", callback,
    { host: publicHost, extra: { "sec-fetch-site": "cross-site" } }, 401],
];
for (const [label, path, options, expected] of cases) {
  const reply = await send(path, options);
  assert.equal(reply.statusCode, expected, label);
  if (options.location) assert.equal(new URL(reply.headers.location, options.location).href, options.location, label);
  console.log(JSON.stringify({ label, status: reply.statusCode }));
}
for (const path of ["/login", "/workspace", "/api/auth/session", "/_next/image"]) {
  const reply = await send(path);
  console.log(JSON.stringify({ path, status: reply.statusCode, headers: Object.fromEntries(checks.map(key => [key, reply.headers[key] ?? null])) }));
}
console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite }));
