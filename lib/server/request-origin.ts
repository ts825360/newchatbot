const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const authorityPattern = /^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[::1\])(?::[1-9][0-9]{0,4})?$/i;
const originPattern = /^https?:\/\/([^/?#]+)\/?$/;

function parseOrigin(raw: string): URL | null {
  const authority = originPattern.exec(raw)?.[1];
  if (!authority || authority.length > 259 || !authorityPattern.test(authority)) return null;
  try {
    const url = new URL(raw);
    const expected = url.port ? url.host : url.hostname;
    if (authority.toLowerCase() !== expected &&
      authority.toLowerCase() !== `${expected}:${url.protocol === "https:" ? "443" : "80"}`) return null;
    if (url.protocol === "http:" && !loopback.has(url.hostname)) return null;
    return url;
  } catch { return null; }
}

// An authority selects exactly one canonical origin, including its scheme.
export function readAllowedOrigins(raw = process.env.CHURCH_ALLOWED_ORIGINS): URL[] | null {
  if (!raw?.trim() || raw.length > 4096) return null;
  const origins = raw.split(",").map(value => parseOrigin(value.trim()));
  if (origins.length > 16 || origins.some(origin => !origin)) return null;
  const valid = origins as URL[];
  if (process.env.CHURCH_REQUIRE_HTTPS === "1" && valid.some(origin => origin.protocol !== "https:")) return null;
  return valid.some((site, index) => valid.some((other, i) => i !== index && hostMatches(site, other.host))) ? null : valid;
}

function hostMatches(site: URL, authority: string) {
  const lower = authority.toLowerCase();
  if (lower === site.host) return true;
  return !site.port && lower === `${site.hostname}:${site.protocol === "https:" ? "443" : "80"}`;
}

export function approvedRequestOrigin(host: string | null) {
  const configured = process.env.CHURCH_ALLOWED_ORIGINS;
  if (configured !== undefined || process.env.NODE_ENV === "production" || process.env.CHURCH_REQUIRE_HTTPS === "1") {
    const sites = readAllowedOrigins(configured);
    if (!sites) return { ok: false, status: 503 } as const;
    const site = host && sites.find(origin => hostMatches(origin, host));
    return site ? { ok: true, site } as const : { ok: false, status: 421 } as const;
  }
  const site = host && parseOrigin(`http://${host}`);
  return site ? { ok: true, site } as const : { ok: false, status: 421 } as const;
}

export function isApprovedRequestOrigin(headers: Headers, site: URL, mutation: boolean) {
  const origin = headers.get("origin");
  if (origin !== null && origin !== site.origin) return false;
  return !mutation || headers.get("sec-fetch-site") !== "cross-site";
}
