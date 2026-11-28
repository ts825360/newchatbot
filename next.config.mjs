/** @type {import('next').NextConfig} */
const nextConfig = {
  output: process.env.CHURCH_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  images: { unoptimized: true },
  async headers() {
    return [
      { source: "/:path*", headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ] },
      // Keep the stricter attachment CSP independent. This is not a script CSP.
      { source: "/:page(login|signup|rooms|workspace|settings|devotions|members|admin)", headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      ] },
    ];
  },
  async redirects() {
    return [{ source: "/", destination: "/login", permanent: false }];
  },
  logging: { incomingRequests: { ignore: [/\/api\/integrations\/google\/callback/] } },
  outputFileTracingExcludes: { "/*": ["./.local/**/*", "./.env*", "./tests/**/*", "./docs/**/*", "./.git/**/*"] },
};

export default nextConfig;
