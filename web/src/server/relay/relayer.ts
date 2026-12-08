import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  decodeEventLog,
  encodeFunctionData,
  formatEther,
  formatUnits,
  http,
  HttpRequestError,
  isHex,
  keccak256,
  parseEther,
  parseGwei,
  TimeoutError,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumFork, isAnvilAccount, localAnvil, TUSD8_DECIMALS, txUrl } from "@aevum-kit/aevum";
import { explainFullHouseError, explainTokenRevert, fullHouseAbi } from "@full-house/fullhouse";
import type { Network } from "@/lib/env";
import { requestKey, subjectOf, type RelayRequest } from "./request";

/**
 * The FullHouse relayer. People sign; this submits their signed message and pays the gas from RELAYER_PRIVATE_KEY.
 *
 * What it can't do, by construction: move anyone's money anywhere they didn't sign for. Every payment is the payer's
 * own EIP-3009 signature with `to` = FullHouse and a nonce bound to one booking; every cancel or IOU tag is the
 * signer's own EIP-712 signature. The relayer holds gas only, never tUSD8.
 *
 * What it can do: refuse or delay. Anyone can call `expire` after the deadline, so a censoring relayer can at worst
 * delay a refund until then.
 *
 * Anyone on the internet can call it, and every transaction costs the relayer's gas. The rails, in order:
 *  1. Only the configured FullHouse, only the seven calls in request.ts. Never an arbitrary call.
 *  2. Per-IP limits (on an IP the host vouches for: TRUSTED_IP_HEADER is required in production), a cap on queued
 *     requests, and a daily transaction cap.
 *  3. Short signature windows (at most an hour, at least 30 s left by the chain's clock, so a signature can't expire
 *     between simulation and inclusion), a minimum seat price for new bookings, and the amount the payer signed must
 *     equal what the contract will pull.
 *  4. Simulated before sending. A request that would revert is refused with the reason, and costs nothing.
 *  5. Per-signer limits (per minute and per day), charged only once simulation has proved the signature is real, so
 *     nobody can lock someone else out by sending junk in their name.
 *  6. A gas price cap, a gas limit cap, and a balance floor: below it the relayer says it is out of gas.
 *  7. One transaction at a time, from simulation to receipt, so its nonces never collide and two people racing for
 *     the last seat can't make it pay for a transaction that is bound to revert.
 *  8. If a relayed transaction still reverts on-chain, its signer and IP are refused for a while.
 *  9. It never says "not sent" once a transaction may have reached the network: it signs locally, knows the hash
 *     before broadcasting, and answers "may have gone through" with that hash when it can't tell.
 *
 * The limits live in this process's memory: right for `next start` on one server. On serverless, each instance
 * has its own copy; move them to a shared store first.
 */

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

export const policy = {
  maxWindowSeconds: 3600n,
  /** A signature or booking deadline must be at least this far ahead of the chain's clock to be relayed. */
  minRemainingSeconds: 30n,
  perIpPerMinute: num("RELAYER_PER_IP_PER_MINUTE", 20),
  perSignerPerMinute: num("RELAYER_PER_SIGNER_PER_MINUTE", 6),
  perSignerPerDay: num("RELAYER_PER_SIGNER_PER_DAY", 30),
  dailyTxLimit: num("RELAYER_DAILY_TX_LIMIT", 500),
  maxQueued: 20,
  maxGasPrice: parseGwei(String(num("RELAYER_MAX_GAS_PRICE_GWEI", 10))),
  /**
   * The gas limit of every relayed transaction. No per-request estimate: on Aevum testnet it took 2-4.5 s, most of
   * the wait. The simulation still refuses anything that would revert. The heaviest call measured on a fork of
   * Aevum is about 420k (cancelling a 16-seat booking that refunds 15 payers; MAX_SEATS is 16), so 1M leaves about
   * twice that. A legacy transaction is only charged for the gas it uses.
   */
  maxGas: BigInt(num("RELAYER_MAX_GAS", 1_000_000)),
  minBalance: parseEther(String(num("RELAYER_MIN_BALANCE", 0.005))),
  minSeatPrice: BigInt(num("RELAYER_MIN_SEAT_PRICE_UNITS", 10_000)), // 0.01 tUSD8
  receiptTimeoutMs: 45_000,
  signerBanMs: 24 * 3600_000,
  ipBanMs: 3600_000,
};

// Aevum's public RPC is sometimes slow to connect; viem's default 10 s is too tight.
const RPC_TIMEOUT_MS = 30_000;
const LOCAL_CHAINS = new Set<number>([localAnvil.id, aevumFork.id]);
const isDev = process.env.NODE_ENV !== "production";

export interface RelayResult {
  status: number;
  body: Record<string, unknown>;
}
const refuse = (status: number, code: string, error: string): RelayResult => ({ status, body: { code, error } });

// ---------------------------------------------------------------- key

let cachedAccount: PrivateKeyAccount | null | undefined;
function relayerAccount(): PrivateKeyAccount | undefined {
  if (cachedAccount !== undefined) return cachedAccount ?? undefined;
  const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  cachedAccount = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key) : null;
  return cachedAccount ?? undefined;
}

/** Production needs a client IP the host vouches for; a bare server takes X-Forwarded-For from the client. */
export function trustedIpHeader(): string | undefined {
  return process.env.TRUSTED_IP_HEADER?.trim().toLowerCase() || undefined;
}

/** In production without TRUSTED_IP_HEADER the relayer is off: its per-IP limit would key on a client-chosen value. */
export function missingIpTrust(): boolean {
  return !isDev && !trustedIpHeader();
}

let warnedIp = false;
/** The relayer for a network, if it may run there. anvil's default keys are public, so only on local chains. */
export function relayerFor(net: Network): PrivateKeyAccount | undefined {
  const account = relayerAccount();
  if (!account || !net.fullHouse) return undefined;
  if (isAnvilAccount(account.address) && !LOCAL_CHAINS.has(net.chain.id)) return undefined;
  if (missingIpTrust()) {
    if (!warnedIp) console.error("[relay] off: set TRUSTED_IP_HEADER to the client-IP header your host sets (see web/.env.example)");
    warnedIp = true;
    return undefined;
  }
  return account;
}

export function disabledMessage(net: Network): string {
  // Which settings are missing helps while building, and is nobody else's business once deployed.
  return isDev
    ? `The relayer is off on ${net.label}. Set RELAYER_PRIVATE_KEY in web/.env.local (not an anvil key, except on local chains)${net.fullHouse ? "" : ` and NEXT_PUBLIC_FULLHOUSE_${net.key.toUpperCase()}`}.`
    : "The relayer isn't available right now.";
}

// ---------------------------------------------------------------- limits (in memory, see the note at the top)

const hits = new Map<string, number[]>();
export function rateLimited(bucket: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(bucket) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(bucket, recent);
  if (hits.size > 10_000) for (const [k, times] of hits) if (times.every((t) => now - t >= 60_000)) hits.delete(k);
  return recent.length > max;
}

let day = "";
let sentToday = 0;
const sentBySigner = new Map<string, number>();
function rollDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    sentToday = 0;
    sentBySigner.clear();
  }
}

const bans = new Map<string, number>();
function banned(key: string): boolean {
  const until = bans.get(key);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  bans.delete(key);
  return false;
}

const inFlight = new Set<string>();

// One transaction at a time per process: simulate, send, wait for the receipt, then the next.
let queue: Promise<unknown> = Promise.resolve();
let queued = 0;
function serially<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
/** Start a read now and decide about its result later, without an unhandled rejection in between. */
function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}
function unwrap<T>(r: Settled<T>): T {
  if (!r.ok) throw r.error;
  return r.value;
}

// ---------------------------------------------------------------- errors

function isRevert(e: unknown): boolean {
  return e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError) instanceof ContractFunctionRevertedError;
}

/** True when the request never got a JSON-RPC answer (transport failure or timeout): the node may have acted on it. */
function noAnswer(e: unknown): boolean {
  return e instanceof BaseError && !!e.walk((x) => x instanceof HttpRequestError || x instanceof TimeoutError);
}

/** One plain sentence for a failure that happened before anything was broadcast. */
export function explainRevert(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const known = explainFullHouseError(revert.data?.errorName) ?? explainTokenRevert(revert.reason);
      if (known) return known;
      if (revert.reason) return revert.reason;
      if (revert.data?.errorName) return `The contract refused it (${revert.data.errorName}).`;
    }
    return isDev ? e.shortMessage : "That couldn't be completed, and nothing was sent. Try again.";
  }
  return isDev && e instanceof Error ? e.message : "Something went wrong, and nothing was sent. Try again.";
}

// ---------------------------------------------------------------- the call

function contractCall(req: RelayRequest) {
  switch (req.call) {
    case "createBooking":
      return { functionName: "createBooking", args: [req.venueId, req.seatPrice, req.seats, req.ref, req.salt, req.auth] } as const;
    case "paySeat":
    case "coverRemaining":
    case "settleIou":
      return { functionName: req.call, args: [req.bookingId, req.auth] } as const;
    case "executeAction":
      return { functionName: "executeAction", args: [req.action, req.signature] } as const;
    case "expire":
      return { functionName: "expire", args: [req.bookingId] } as const;
    case "claimRefund":
      return { functionName: "claimRefund", args: [req.account] } as const;
  }
}

const tusd8 = (units: bigint) => `${formatUnits(units, TUSD8_DECIMALS)} tUSD8`;
type Client = ReturnType<typeof createPublicClient>;

/**
 * Policy checks that need the chain. Times are measured against the later of this server's clock and the latest
 * block, because the contract and the token compare with block.timestamp of a block that doesn't exist yet.
 */
async function preflight(req: RelayRequest, client: Client, fullHouse: Address): Promise<RelayResult | undefined> {
  const wall = BigInt(Math.floor(Date.now() / 1000));
  const block = (await client.getBlock()).timestamp;
  const now = block > wall ? block : wall;
  const margin = now + policy.minRemainingSeconds;

  if ("auth" in req) {
    if (req.auth.validBefore <= now) return refuse(422, "SIGNATURE_EXPIRED", "Your signature expired before it was sent. Nothing was charged. Sign again.");
    if (req.auth.validBefore < margin) return refuse(422, "SIGNATURE_TOO_SHORT", "Your signature expires too soon to be sent safely. Nothing was charged. Sign again.");
    if (req.auth.validBefore > now + policy.maxWindowSeconds) return refuse(400, "WINDOW_TOO_LONG", "Signatures must expire within an hour. Sign again.");
  }
  if (req.call === "executeAction") {
    if (req.action.deadline <= now) return refuse(422, "SIGNATURE_EXPIRED", "That signed request expired before it was sent. Nothing changed. Sign again.");
    if (req.action.deadline < margin) return refuse(422, "SIGNATURE_TOO_SHORT", "That signed request expires too soon to be sent safely. Nothing changed. Sign again.");
    if (req.action.deadline > now + policy.maxWindowSeconds) return refuse(400, "WINDOW_TOO_LONG", "Signed requests must expire within an hour. Sign again.");
  }

  let expected: bigint | undefined;
  if (req.call === "createBooking") {
    if (req.seatPrice < policy.minSeatPrice) return refuse(400, "PRICE_TOO_LOW", `The relayer only opens bookings of at least ${tusd8(policy.minSeatPrice)} a seat.`);
    expected = req.seatPrice;
  } else if (req.call === "paySeat" || req.call === "coverRemaining") {
    const b = await client.readContract({ address: fullHouse, abi: fullHouseAbi, functionName: "getBooking", args: [req.bookingId] });
    // Seats can be paid while block.timestamp < deadline. Too close to it, the payment could land a block late.
    if (b.deadline > now && b.deadline < margin) {
      return refuse(422, "TOO_CLOSE_TO_DEADLINE", "This booking closes in under 30 seconds, too soon to send a payment safely. Nothing was charged.");
    }
    expected = req.call === "paySeat" ? b.seatPrice : BigInt(b.seats - b.paidSeats) * b.seatPrice;
  } else if (req.call === "settleIou") {
    expected = await client.readContract({ address: fullHouse, abi: fullHouseAbi, functionName: "iou", args: [req.bookingId, req.auth.from] });
  }
  if (expected !== undefined && "value" in req && req.value !== expected) {
    return refuse(422, "AMOUNT_MISMATCH", `You signed for ${tusd8(req.value)}, but this costs ${tusd8(expected)} now. Nothing was charged. Sign again.`);
  }
  return undefined;
}

/** What happened, read from the receipt's FullHouse events. */
function outcome(receipt: TransactionReceipt, fullHouse: Address) {
  const out: { bookingId?: string; confirmed?: boolean; events: string[] } = { events: [] };
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== fullHouse.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: fullHouseAbi, data: log.data, topics: log.topics });
      out.events.push(ev.eventName);
      if (ev.eventName === "BookingCreated") out.bookingId = ev.args.bookingId.toString();
      if (ev.eventName === "BookingConfirmed") out.confirmed = true;
    } catch {
      // not a FullHouse event
    }
  }
  return out;
}

/** Polls for a receipt until the timeout. RPC errors along the way are retried, never reported as "not sent". */
async function receiptOf(client: Client, hash: Hex, timeoutMs: number): Promise<TransactionReceipt | undefined> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      return await client.getTransactionReceipt({ hash });
    } catch {
      // not mined yet, or the RPC hiccupped: ask again
    }
    // Blocks come about every second: ask a few times a second so a landed transaction is seen promptly.
    await new Promise((r) => setTimeout(r, 250));
  }
  return undefined;
}

/** Validate, simulate, send and wait. `req` has already passed parseRelayRequest; `ip` is the caller's address. */
export async function relay(req: RelayRequest, net: Network, account: PrivateKeyAccount, ip: string): Promise<RelayResult> {
  const fullHouse = net.fullHouse!;
  const subject = `${net.chain.id}:${subjectOf(req)}`;
  if (banned(`ip:${ip}`) || banned(`signer:${subject}`)) {
    return refuse(403, "BANNED", "The relayer won't send for this address for now, because one of its transactions failed on-chain.");
  }
  // Keyed on the exact request (its signature), not on who it claims to be from, so junk in someone's name
  // can't make their real request look like a duplicate.
  const flightKey = `${net.chain.id}:${requestKey(req)}`;
  if (inFlight.has(flightKey)) return refuse(409, "IN_FLIGHT", "This is already being sent. Wait for it to finish.");
  if (queued >= policy.maxQueued) return refuse(503, "BUSY", "The relayer is busy. Try again in a minute.");

  const client = createPublicClient({ chain: net.chain, transport: http(net.chain.rpcUrls.default.http[0], { timeout: RPC_TIMEOUT_MS }) });

  inFlight.add(flightKey);
  queued++;
  try {
    return await serially(async () => {
      let hash: Hex | undefined;
      let explorer: string | undefined;
      const mayHaveGone = (): RelayResult => ({
        status: 202,
        body: { status: "unknown", hash, explorer, message: "It may have gone through. Check the link before you sign again." },
      });
      try {
        const { functionName, args } = contractCall(req);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const call = { account, address: fullHouse, abi: fullHouseAbi, functionName, args } as any;

        // Every read below is independent of the others, so they all go out at once (one round trip instead of
        // five). The checks are still applied one by one, in the same order, and nothing is signed or sent until
        // every one has passed. A refused request only costs a few wasted reads.
        const checks = {
          early: settle(preflight(req, client, fullHouse)),
          simulation: settle(client.simulateContract(call)),
          gasPrice: settle(client.getGasPrice()),
          balance: settle(client.getBalance({ address: account.address })),
          nonce: settle(client.getTransactionCount({ address: account.address, blockTag: "pending" })),
        };

        const early = unwrap(await checks.early);
        if (early) return early;
        rollDay();
        if (sentToday >= policy.dailyTxLimit) return refuse(503, "DAILY_LIMIT", "The relayer reached its daily limit. Try again tomorrow.");

        // Simulate first: a request that would revert is refused here, for free, with the reason.
        const simulation = await checks.simulation;
        if (!simulation.ok) {
          const e = simulation.error;
          // Only a real revert means the request is bad. A timeout or RPC error says nothing about it.
          if (isRevert(e)) return refuse(422, "WOULD_REVERT", explainRevert(e));
          console.error("[relay] simulation failed without a revert:", e instanceof BaseError ? e.shortMessage : e);
          return refuse(502, "NETWORK_ERROR", "Couldn't reach the network to check this, so nothing was sent. Try again.");
        }

        // Only now is the signature known to be real, so only now does it count against its signer.
        if (rateLimited(`signer:${subject}`, policy.perSignerPerMinute)) {
          return refuse(429, "RATE_LIMITED", "Too many requests for this address. Wait a minute.");
        }
        if ((sentBySigner.get(subject) ?? 0) >= policy.perSignerPerDay) {
          return refuse(429, "SIGNER_DAILY_LIMIT", "This address has reached the relayer's daily limit. Try again tomorrow.");
        }

        const gasPrice = unwrap(await checks.gasPrice);
        if (gasPrice > policy.maxGasPrice) {
          return refuse(503, "GAS_PRICE_HIGH", "Network fees are unusually high right now, so the relayer is waiting. Try again later.");
        }
        const gas = policy.maxGas;

        const balance = unwrap(await checks.balance);
        if (balance < policy.minBalance || balance < gas * gasPrice) {
          console.error(`[relay] out of gas: ${formatEther(balance)} left on ${net.label}`);
          return refuse(503, "RELAYER_OUT_OF_GAS", "The relayer is out of gas, so nothing was sent. Your signature wasn't used; try again later.");
        }

        // Read alongside the checks. Jobs run one at a time, and "pending" also counts an earlier transaction
        // that is still waiting to land, so nothing else can take this nonce in between.
        const nonce = unwrap(await checks.nonce);
        // Sign here so the hash is known before anything leaves this process.
        const serializedTransaction = await account.signTransaction({
          type: "legacy",
          chainId: net.chain.id,
          to: fullHouse,
          data: encodeFunctionData({ abi: fullHouseAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]),
          gas,
          gasPrice,
          nonce,
          value: 0n,
        });
        hash = keccak256(serializedTransaction);
        explorer = net.hasExplorer ? txUrl(hash) : undefined;
        sentToday++;
        sentBySigner.set(subject, (sentBySigner.get(subject) ?? 0) + 1);

        try {
          await client.sendRawTransaction({ serializedTransaction });
        } catch (e) {
          // A JSON-RPC error is the node saying no: nothing was sent. No answer at all could mean either.
          if (!noAnswer(e) && !(e instanceof BaseError && /already known|known transaction/i.test(e.message))) {
            sentToday--;
            sentBySigner.set(subject, (sentBySigner.get(subject) ?? 1) - 1);
            if (e instanceof BaseError && /insufficient funds/i.test(e.message)) {
              return refuse(503, "RELAYER_OUT_OF_GAS", "The relayer is out of gas, so nothing was sent. Try again later.");
            }
            console.error("[relay] node rejected the transaction:", e instanceof BaseError ? e.shortMessage : e);
            return refuse(502, "NOT_SENT", "The network refused the transaction, so nothing was sent. Try again.");
          }
          console.error("[relay] no answer to sendRawTransaction; waiting for", hash);
        }

        // Hold the queue until this nonce is settled or the timeout passes, so the next job doesn't race it.
        const receipt = await receiptOf(client, hash, policy.receiptTimeoutMs);
        if (!receipt) return mayHaveGone();
        if (receipt.status !== "success") {
          // It passed simulation and still failed: refuse its signer and IP for a while, so this can't be farmed.
          bans.set(`signer:${subject}`, Date.now() + policy.signerBanMs);
          bans.set(`ip:${ip}`, Date.now() + policy.ipBanMs);
          console.error(`[relay] relayed tx reverted on-chain: ${hash}`);
          return { status: 422, body: { status: "reverted", code: "REVERTED", hash, explorer, error: "The transaction was sent but failed on-chain. No tokens moved." } };
        }
        return { status: 200, body: { status: "success", hash, explorer, block: receipt.blockNumber.toString(), ...outcome(receipt, fullHouse) } };
      } catch (e) {
        console.error("[relay] failed:", e instanceof BaseError ? e.shortMessage : e);
        if (hash) return mayHaveGone(); // signed and possibly broadcast: never claim it wasn't
        if (e instanceof BaseError && /insufficient funds/i.test(e.message)) {
          return refuse(503, "RELAYER_OUT_OF_GAS", "The relayer is out of gas, so nothing was sent. Try again later.");
        }
        return refuse(502, "RELAY_FAILED", explainRevert(e));
      }
    });
  } finally {
    queued--;
    inFlight.delete(flightKey);
  }
}

/** For GET /api/relay: is the relayer on, and does it have gas? */
export async function relayerStatus(net: Network) {
  const account = relayerFor(net);
  if (!account) return { enabled: false, relayer: null, outOfGas: false, fullHouse: net.fullHouse ?? null };
  const client = createPublicClient({ chain: net.chain, transport: http(net.chain.rpcUrls.default.http[0], { timeout: RPC_TIMEOUT_MS }) });
  let outOfGas = false;
  try {
    outOfGas = (await client.getBalance({ address: account.address })) < policy.minBalance;
  } catch {
    // RPC unreachable: report enabled, the POST will say what went wrong
  }
  return { enabled: true, relayer: account.address, outOfGas, fullHouse: net.fullHouse };
}
