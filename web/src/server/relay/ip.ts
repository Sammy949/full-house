import { trustedIpHeader } from "./relayer";

/**
 * The caller's IP, for rate limits. Clients can write any X-Forwarded-For they like, and a bare `next start` passes
 * theirs through untouched, so in production the relayer only runs with TRUSTED_IP_HEADER set to a header the host
 * itself sets (Vercel: x-vercel-forwarded-for, Cloudflare: cf-connecting-ip, or X-Real-IP / X-Forwarded-For from a
 * proxy that OVERWRITES it). Without it (development only) this falls back to the last X-Forwarded-For entry.
 */
export function clientIp(req: Request): string {
  const trusted = trustedIpHeader();
  if (trusted) return req.headers.get(trusted)?.split(",")[0]?.trim() || "unknown";
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",").at(-1)?.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

