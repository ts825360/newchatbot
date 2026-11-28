import { get } from "node:http";
import { readAllowedOrigins } from "../lib/server/request-origin.ts";

const site = readAllowedOrigins()?.[0];
if (!site) process.exit(1);

get({
  host: "127.0.0.1",
  port: process.env.PORT || 3000,
  path: "/api/auth/session",
  headers: { Host: site.host },
  timeout: 3500,
}, response => {
  let body = "";
  response.setEncoding("utf8");
  response.on("data", chunk => {
    body += chunk;
    if (body.length > 4096) response.destroy(new Error("Invalid health response"));
  });
  response.on("error", () => { process.exitCode = 1; });
  response.on("end", () => {
    try {
      if (response.statusCode !== 200 || JSON.parse(body).profile !== null) process.exitCode = 1;
    } catch { process.exitCode = 1; }
  });
}).on("timeout", function () { this.destroy(); })
  .on("error", () => { process.exitCode = 1; });
