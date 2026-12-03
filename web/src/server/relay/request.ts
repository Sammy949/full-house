import { isAddress, isHex, type Address, type Hex } from "viem";
import { toAuth, type Action, type ActionKind, type Auth } from "@full-house/fullhouse";

/**
 * The only calls the relayer will make. Each maps to one FullHouse function; nothing else can be forwarded.
 *  - Payments (the payer's EIP-3009 signature moves the money): createBooking, paySeat, coverRemaining, settleIou.
 *  - Signed actions (the signer's EIP-712 signature): executeAction (cancel seat, cancel booking, tag an IOU).
 *  - Permissionless upkeep (no signature, money only ever goes to the owner): expire, claimRefund.
 */
export type RelayRequest =
  | { call: "createBooking"; venueId: bigint; seatPrice: bigint; seats: number; ref: Hex; salt: Hex; auth: Auth; value: bigint }
  | { call: "paySeat" | "coverRemaining" | "settleIou"; bookingId: bigint; auth: Auth; value: bigint }
  | { call: "executeAction"; action: Action; signature: Hex }
  | { call: "expire"; bookingId: bigint }
  | { call: "claimRefund"; account: Address };

export type Parsed = { ok: true; req: RelayRequest } | { ok: false; error: string };

const MAX_UINT96 = (1n << 96n) - 1n;

const uint = (v: unknown, max: bigint): bigint | undefined => {
  if (typeof v !== "string" || !/^\d{1,78}$/.test(v)) return undefined;
  const n = BigInt(v);
  return n <= max ? n : undefined;
};
const MAX_UINT256 = (1n << 256n) - 1n;
const bytes32 = (v: unknown): Hex | undefined => (typeof v === "string" && isHex(v) && v.length === 66 ? (v as Hex) : undefined);
const address = (v: unknown): Address | undefined => (typeof v === "string" && isAddress(v) ? (v as Address) : undefined);
const small = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
const obj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** A payment signature: who signed, the window, the amount they signed for, and a 65-byte signature. */
function parseAuth(v: unknown): { auth: Auth; value: bigint } | undefined {
  const a = obj(v);
  if (!a) return undefined;
  const from = address(a.from);
  const validAfter = uint(a.validAfter, MAX_UINT256);
  const validBefore = uint(a.validBefore, MAX_UINT256);
  const value = uint(a.value, MAX_UINT256);
  const sig = a.signature;
  // Only plain 65-byte ECDSA signatures: FullHouse passes v, r, s to tUSD8 (a smart account's 1271 check still runs).
  if (!from || validAfter === undefined || validBefore === undefined || value === undefined) return undefined;
  if (!(typeof sig === "string" && isHex(sig) && sig.length === 132)) return undefined;
  try {
    return { auth: toAuth(from, validAfter, validBefore, sig as Hex), value };
  } catch {
    return undefined;
  }
}

function parseAction(v: unknown): Action | undefined {
  const a = obj(v);
  if (!a) return undefined;
  const kind = small(a.kind, 0, 2);
  const bookingId = uint(a.bookingId, MAX_UINT256);
  const bookingHash = bytes32(a.bookingHash);
  const signer = address(a.signer);
  const debtor = address(a.debtor);
  const seats = small(a.seats, 0, 255);
  const nonce = uint(a.nonce, MAX_UINT256);
  const deadline = uint(a.deadline, MAX_UINT256);
  if (kind === undefined || bookingId === undefined || !bookingHash || !signer || !debtor) return undefined;
  if (seats === undefined || nonce === undefined || deadline === undefined) return undefined;
  return { kind: kind as ActionKind, bookingId, bookingHash, signer, debtor, seats, nonce, deadline };
}

/** Strict shape check. Unknown calls and malformed fields are refused before anything touches the chain. */
export function parseRelayRequest(body: unknown): Parsed {
  const b = obj(body);
  if (!b) return { ok: false, error: "Malformed request." };
  const bad = (what: string): Parsed => ({ ok: false, error: `Malformed ${what} request.` });

  switch (b.call) {
    case "createBooking": {
      const venueId = uint(b.venueId, MAX_UINT256);
      const seatPrice = uint(b.seatPrice, MAX_UINT96);
      const seats = small(b.seats, 0, 255);
      const ref = bytes32(b.ref);
      const salt = bytes32(b.salt);
      const signed = parseAuth(b.auth);
      if (venueId === undefined || seatPrice === undefined || seats === undefined || !ref || !salt || !signed) return bad("createBooking");
      return { ok: true, req: { call: "createBooking", venueId, seatPrice, seats, ref, salt, ...signed } };
    }
    case "paySeat":
    case "coverRemaining":
    case "settleIou": {
      const bookingId = uint(b.bookingId, MAX_UINT256);
      const signed = parseAuth(b.auth);
      if (bookingId === undefined || !signed) return bad(b.call);
      return { ok: true, req: { call: b.call, bookingId, ...signed } };
    }
    case "executeAction": {
      const action = parseAction(b.action);
      const sig = b.signature;
      // Any length: EIP-1271 smart accounts may sign actions with longer signatures. Capped to keep calldata small.
      if (!action || !(typeof sig === "string" && isHex(sig) && sig.length >= 4 && sig.length <= 2 + 2 * 1024)) return bad("executeAction");
      return { ok: true, req: { call: "executeAction", action, signature: sig as Hex } };
    }
    case "expire": {
      const bookingId = uint(b.bookingId, MAX_UINT256);
      if (bookingId === undefined) return bad("expire");
      return { ok: true, req: { call: "expire", bookingId } };
    }
    case "claimRefund": {
      const account = address(b.account);
      if (!account) return bad("claimRefund");
      return { ok: true, req: { call: "claimRefund", account } };
    }
    default:
      return { ok: false, error: "The relayer only sends FullHouse bookings, seat payments, backstops, IOU settlements, signed cancels, expiries and refund claims." };
  }
}

/** Who a request is for (rate limits and duplicate detection key on it). */
export function subjectOf(req: RelayRequest): string {
  switch (req.call) {
    case "createBooking":
    case "paySeat":
    case "coverRemaining":
    case "settleIou":
      return req.auth.from.toLowerCase();
    case "executeAction":
      return req.action.signer.toLowerCase();
    case "expire":
      return `booking:${req.bookingId}`;
    case "claimRefund":
      return req.account.toLowerCase();
  }
}

/**
 * What makes a request unique: its signature (or, for the unsigned calls, the booking or account). Two copies of the
 * same signed request are duplicates; two different requests naming the same address are not.
 */
export function requestKey(req: RelayRequest): string {
  switch (req.call) {
    case "createBooking":
    case "paySeat":
    case "coverRemaining":
    case "settleIou":
      return `${req.call}:${req.auth.r}${req.auth.s.slice(2)}${req.auth.v}`.toLowerCase();
    case "executeAction":
      return `executeAction:${req.signature}`.toLowerCase();
    case "expire":
      return `expire:${req.bookingId}`;
    case "claimRefund":
      return `claimRefund:${req.account}`.toLowerCase();
  }
}
