import { hexToString, stringToHex, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { fullHouseAbi } from "./abi";
import { actionTypedData, paymentTypedData } from "./typedData";
import { ActionKind, type Action } from "./types";

/**
 * Builders that read what a signature must commit to (amount, nonce, booking hash) from the chain and return
 * the typed data to sign. They never sign or send anything.
 *
 * Signatures are short-lived on purpose: a payment or action that sits unsent is one that can surprise its
 * signer later. The relayer refuses windows longer than an hour.
 */
export const DEFAULT_SIGNATURE_SECONDS = 600;

interface Common {
  client: PublicClient;
  fullHouse: Address;
  /** How long the signature stays valid. Default 10 minutes. */
  seconds?: number;
}

/**
 * A signature window measured on the chain's clock, not this device's: the token and the relayer compare with block
 * time, and a phone whose clock runs a few minutes slow would otherwise sign something already expired.
 */
async function chainWindow(client: PublicClient, seconds = DEFAULT_SIGNATURE_SECONDS) {
  const { timestamp } = await client.getBlock();
  return { validAfter: 0n, validBefore: timestamp + BigInt(seconds) };
}

async function chainAndToken(client: PublicClient, fullHouse: Address) {
  const [chainId, token] = await Promise.all([
    client.getChainId(),
    client.readContract({ address: fullHouse, abi: fullHouseAbi, functionName: "token" }),
  ]);
  return { chainId, token };
}

/** A booking reference like "Table 4, Sat 8pm" as bytes32 (at most 32 bytes of UTF-8). */
export function refFromText(text: string): Hex {
  if (new TextEncoder().encode(text).length > 32) throw new Error("The reference must be 32 bytes or fewer.");
  return stringToHex(text, { size: 32 });
}

/** The text of a bytes32 reference (trailing zero bytes dropped). */
export function refToText(ref: Hex): string {
  return hexToString(ref, { size: 32 }).replace(/\0+$/, "");
}

/** A random salt, so the same organiser can open two bookings with identical terms. */
export function randomSalt(): Hex {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** The organiser opens a booking and pays their own seat in one signature. */
export async function prepareCreate(
  p: Common & { organiser: Address; venueId: bigint; seatPrice: bigint; seats: number; ref: Hex; salt?: Hex },
) {
  const salt = p.salt ?? randomSalt();
  // Independent reads go out together: one round trip instead of three.
  const [{ chainId, token }, nonce, window] = await Promise.all([
    chainAndToken(p.client, p.fullHouse),
    p.client.readContract({
      address: p.fullHouse,
      abi: fullHouseAbi,
      functionName: "createNonce",
      args: [p.organiser, p.venueId, p.seatPrice, p.seats, p.ref, salt],
    }),
    chainWindow(p.client, p.seconds),
  ]);
  const message = { from: p.organiser, value: p.seatPrice, nonce, ...window };
  return { salt, ...window, typedData: paymentTypedData(chainId, token, p.fullHouse, message) };
}

/** A friend pays their seat. */
export async function prepareSeat(p: Common & { bookingId: bigint; payer: Address }) {
  const [{ chainId, token }, booking, nonce, window] = await Promise.all([
    chainAndToken(p.client, p.fullHouse),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "getBooking", args: [p.bookingId] }),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "seatNonce", args: [p.bookingId, p.payer] }),
    chainWindow(p.client, p.seconds),
  ]);
  const message = { from: p.payer, value: booking.seatPrice, nonce, ...window };
  return { ...window, typedData: paymentTypedData(chainId, token, p.fullHouse, message) };
}

/** The organiser pays every seat still missing, and the booking confirms. */
export async function prepareCover(p: Common & { bookingId: bigint; organiser: Address }) {
  const [{ chainId, token }, booking, window] = await Promise.all([
    chainAndToken(p.client, p.fullHouse),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "getBooking", args: [p.bookingId] }),
    chainWindow(p.client, p.seconds),
  ]);
  // The nonce depends on how many seats are paid, so it waits for the booking.
  const nonce = await p.client.readContract({
    address: p.fullHouse,
    abi: fullHouseAbi,
    functionName: "coverNonce",
    args: [p.bookingId, booking.paidSeats],
  });
  const value = BigInt(booking.seats - booking.paidSeats) * booking.seatPrice;
  return { ...window, value, typedData: paymentTypedData(chainId, token, p.fullHouse, { from: p.organiser, value, nonce, ...window }) };
}

/** A debtor pays the organiser everything they owe on a booking. */
export async function prepareSettle(p: Common & { bookingId: bigint; debtor: Address }) {
  const [{ chainId, token }, value, nonce, window] = await Promise.all([
    chainAndToken(p.client, p.fullHouse),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "iou", args: [p.bookingId, p.debtor] }),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "iouNonce", args: [p.bookingId, p.debtor] }),
    chainWindow(p.client, p.seconds),
  ]);
  return { ...window, value, typedData: paymentTypedData(chainId, token, p.fullHouse, { from: p.debtor, value, nonce, ...window }) };
}

/** A signed cancel (seat or booking) or IOU tag. Signing it uses up the signer's next action nonce. */
export async function prepareAction(
  p: Common & { kind: ActionKind; bookingId: bigint; signer: Address; debtor?: Address; seats?: number },
) {
  const [chainId, booking, nonce, block] = await Promise.all([
    p.client.getChainId(),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "getBooking", args: [p.bookingId] }),
    p.client.readContract({ address: p.fullHouse, abi: fullHouseAbi, functionName: "nonces", args: [p.signer] }),
    p.client.getBlock(),
  ]);
  const isIou = p.kind === ActionKind.AssignIou;
  const action: Action = {
    kind: p.kind,
    bookingId: p.bookingId,
    bookingHash: booking.bookingHash,
    signer: p.signer,
    debtor: isIou ? (p.debtor ?? zeroAddress) : zeroAddress,
    seats: isIou ? (p.seats ?? 0) : 0,
    nonce,
    // The contract compares with block.timestamp, so take the deadline from the chain's clock, not this machine's.
    deadline: block.timestamp + BigInt(p.seconds ?? DEFAULT_SIGNATURE_SECONDS),
  };
  return { action, typedData: actionTypedData(chainId, p.fullHouse, action) };
}
