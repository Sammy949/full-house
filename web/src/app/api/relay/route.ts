import { NextResponse } from "next/server";
import { defaultNetwork, networkByChainId, type Network } from "@/lib/env";
import { parseRelayRequest } from "@/server/relay/request";
import { disabledMessage, missingIpTrust, policy, rateLimited, relay, relayerFor, relayerStatus, trustedIpHeader } from "@/server/relay/relayer";

/**
 * POST /api/relay: submit a signed FullHouse request and pay its gas. See src/server/relay/relayer.ts for the
 * rails, and request.ts for the request shapes. GET /api/relay?chainId=…: is the relayer on, and does it have gas.
 */
export const runtime = "nodejs";

const MAX_BODY_BYTES = 8 * 1024;

/**
 * The caller's IP, for rate limits. Clients can write any X-Forwarded-For they like, and a bare `next start` passes
 * theirs through untouched, so in production the relayer only runs with TRUSTED_IP_HEADER set to a header the host
 * itself sets (Vercel: x-vercel-forwarded-for, Cloudflare: cf-connecting-ip, or X-Real-IP / X-Forwarded-For from a
 * proxy that OVERWRITES it). Without it (development only) this falls back to the last X-Forwarded-For entry.
 */
function clientIp(req: Request): string {
  const trusted = trustedIpHeader();
  if (trusted) return req.headers.get(trusted)?.split(",")[0]?.trim() || "unknown";
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",").at(-1)?.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** The body as text, or undefined if it is larger than `max` bytes. Stops reading as soon as it passes the cap. */
async function readCapped(req: Request, max: number): Promise<string | undefined> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return undefined;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

const fail = (status: number, code: string, error: string) => NextResponse.json({ code, error }, { status });

function networkFor(chainId: unknown): Network | undefined {
  if (chainId === undefined || chainId === null || chainId === "") return defaultNetwork;
  return networkByChainId(Number(chainId));
}

export async function GET(req: Request) {
  const net = networkFor(new URL(req.url).searchParams.get("chainId"));
  if (!net) return fail(400, "UNKNOWN_NETWORK", "This network isn't enabled in the app.");
  return NextResponse.json(await relayerStatus(net));
}

export async function POST(req: Request) {
  // Without a trusted client IP there is no per-IP limit worth the name, so don't even read the body.
  if (missingIpTrust()) return fail(503, "RELAYER_OFF", "The relayer isn't available right now.");
  const ip = clientIp(req);
  if (rateLimited(`ip:${ip}`, policy.perIpPerMinute)) return fail(429, "RATE_LIMITED", "Too many requests. Wait a minute.");

  const text = await readCapped(req, MAX_BODY_BYTES);
  if (text === undefined) return fail(413, "TOO_LARGE", "Request too large.");
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "BAD_REQUEST", "Invalid JSON.");
  }

  const net = networkFor(body?.chainId);
  if (!net) return fail(400, "UNKNOWN_NETWORK", "This network isn't enabled in the app.");
  const account = relayerFor(net);
  if (!account) return fail(503, "RELAYER_OFF", disabledMessage(net));

  const parsed = parseRelayRequest(body);
  if (!parsed.ok) return fail(400, "BAD_REQUEST", parsed.error);

  const { status, body: out } = await relay(parsed.req, net, account, ip);
  return NextResponse.json(out, { status });
}
