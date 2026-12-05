import { NextResponse } from "next/server";
import { createPublicClient, http } from "viem";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { buildRelayBody, parseOp } from "@/lib/ops";
import { parseRelayRequest } from "@/server/relay/request";
import { clientIp } from "@/server/relay/ip";
import { missingIpTrust, policy, rateLimited, relay, relayerFor } from "@/server/relay/relayer";
import { DEMO_PER_IP_PER_MINUTE, demoAccount, demoPeople } from "@/server/demo";

/**
 * GET /api/demo: the demo people (name + address). POST /api/demo { chainId, person, op }: do `op` as that
 * person. The server builds the exact FullHouse payload with the SDK, signs it with the person's key and hands it
 * to the same relayer path as /api/relay, so every check there still applies. It signs nothing else.
 */
export const runtime = "nodejs";

const fail = (status: number, code: string, error: string) => NextResponse.json({ code, error }, { status });

export async function GET() {
  return NextResponse.json({ people: demoPeople() });
}

export async function POST(req: Request) {
  if (missingIpTrust()) return fail(503, "RELAYER_OFF", "The relayer isn't available right now.");
  const ip = clientIp(req);
  if (rateLimited(`demo:${ip}`, DEMO_PER_IP_PER_MINUTE) || rateLimited(`ip:${ip}`, policy.perIpPerMinute)) {
    return fail(429, "RATE_LIMITED", "Too many demo actions. Wait a minute.");
  }
  const text = await req.text();
  if (text.length > 2048) return fail(413, "TOO_LARGE", "Request too large.");
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "BAD_REQUEST", "Invalid JSON.");
  }

  const net = body.chainId === undefined ? defaultNetwork : networkByChainId(Number(body.chainId));
  if (!net?.fullHouse) return fail(400, "UNKNOWN_NETWORK", "This network isn't enabled in the app.");
  const relayer = relayerFor(net);
  if (!relayer) return fail(503, "RELAYER_OFF", "The relayer isn't available right now.");
  const person = typeof body.person === "string" ? demoAccount(body.person) : undefined;
  if (!person) return fail(400, "UNKNOWN_PERSON", "That demo person doesn't exist.");
  const op = parseOp(body.op);
  if (!op) return fail(400, "BAD_REQUEST", "Malformed demo action.");

  const client = createPublicClient({ chain: net.chain, transport: http(net.chain.rpcUrls.default.http[0], { timeout: 30_000 }) });
  let relayBody: Record<string, unknown>;
  try {
    relayBody = await buildRelayBody(client as never, net.fullHouse, person.address, (td) => person.signTypedData(td as never), op);
  } catch {
    return fail(502, "NETWORK_ERROR", "Couldn't read the booking from the chain. Try again.");
  }
  const parsed = parseRelayRequest({ chainId: net.chain.id, ...relayBody });
  if (!parsed.ok) return fail(400, "BAD_REQUEST", parsed.error);
  const { status, body: out } = await relay(parsed.req, net, relayer, ip);
  return NextResponse.json(out, { status });
}
