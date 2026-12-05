import type { Address, Hex, PublicClient, TypedDataDefinition } from "viem";
import { ActionKind, prepareAction, prepareCover, prepareCreate, prepareSeat, prepareSettle } from "@full-house/fullhouse";

/**
 * Everything a person can do in the app, as one value. Both signing paths turn an Op into the same
 * POST /api/relay body: the wallet path signs in the browser, the demo path signs on the server.
 */
export type Op =
  | { op: "create"; venueId: string; seatPrice: string; seats: number; ref: Hex }
  | { op: "pay"; bookingId: string }
  | { op: "cover"; bookingId: string }
  | { op: "settle"; bookingId: string }
  | { op: "cancelSeat"; bookingId: string }
  | { op: "cancelBooking"; bookingId: string }
  | { op: "tag"; bookingId: string; debtor: Address; seats: number }
  | { op: "expire"; bookingId: string };

export type Sign = (typedData: TypedDataDefinition) => Promise<Hex>;

const str = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));

async function payment(sign: Sign, from: Address, p: { validAfter: bigint; validBefore: bigint; typedData: TypedDataDefinition & { message: { value: bigint } } }) {
  const signature = await sign(p.typedData);
  return { from, validAfter: `${p.validAfter}`, validBefore: `${p.validBefore}`, value: `${p.typedData.message.value}`, signature };
}

async function action(client: PublicClient, fullHouse: Address, sign: Sign, signer: Address, kind: ActionKind, bookingId: bigint, extra?: { debtor: Address; seats: number }) {
  const { action, typedData } = await prepareAction({ client, fullHouse, kind, bookingId, signer, ...extra });
  return { call: "executeAction", action: str(action as unknown as Record<string, unknown>), signature: await sign(typedData as unknown as TypedDataDefinition) };
}

/** Reads what the signature must commit to from the chain, asks `sign` for it, and returns the relay body. */
export async function buildRelayBody(client: PublicClient, fullHouse: Address, signer: Address, sign: Sign, o: Op): Promise<Record<string, unknown>> {
  const c = { client, fullHouse };
  switch (o.op) {
    case "create": {
      const p = await prepareCreate({ ...c, organiser: signer, venueId: BigInt(o.venueId), seatPrice: BigInt(o.seatPrice), seats: o.seats, ref: o.ref });
      return { call: "createBooking", venueId: o.venueId, seatPrice: o.seatPrice, seats: o.seats, ref: o.ref, salt: p.salt, auth: await payment(sign, signer, p as never) };
    }
    case "pay": {
      const p = await prepareSeat({ ...c, bookingId: BigInt(o.bookingId), payer: signer });
      return { call: "paySeat", bookingId: o.bookingId, auth: await payment(sign, signer, p as never) };
    }
    case "cover": {
      const p = await prepareCover({ ...c, bookingId: BigInt(o.bookingId), organiser: signer });
      return { call: "coverRemaining", bookingId: o.bookingId, auth: await payment(sign, signer, p as never) };
    }
    case "settle": {
      const p = await prepareSettle({ ...c, bookingId: BigInt(o.bookingId), debtor: signer });
      return { call: "settleIou", bookingId: o.bookingId, auth: await payment(sign, signer, p as never) };
    }
    case "cancelSeat":
      return action(client, fullHouse, sign, signer, ActionKind.CancelSeat, BigInt(o.bookingId));
    case "cancelBooking":
      return action(client, fullHouse, sign, signer, ActionKind.CancelBooking, BigInt(o.bookingId));
    case "tag":
      return action(client, fullHouse, sign, signer, ActionKind.AssignIou, BigInt(o.bookingId), { debtor: o.debtor, seats: o.seats });
    case "expire":
      return { call: "expire", bookingId: o.bookingId };
  }
}

/** Strict shape check for an Op arriving over HTTP (the demo route). */
export function parseOp(v: unknown): Op | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const id = (x: unknown) => typeof x === "string" && /^\d{1,20}$/.test(x);
  switch (o.op) {
    case "create":
      return id(o.venueId) && id(o.seatPrice) && typeof o.seats === "number" && Number.isInteger(o.seats) && typeof o.ref === "string" && /^0x[0-9a-fA-F]{64}$/.test(o.ref)
        ? { op: "create", venueId: o.venueId as string, seatPrice: o.seatPrice as string, seats: o.seats, ref: o.ref as Hex }
        : undefined;
    case "pay":
    case "cover":
    case "settle":
    case "cancelSeat":
    case "cancelBooking":
    case "expire":
      return id(o.bookingId) ? ({ op: o.op, bookingId: o.bookingId as string } as Op) : undefined;
    case "tag":
      return id(o.bookingId) && typeof o.debtor === "string" && /^0x[0-9a-fA-F]{40}$/.test(o.debtor) && typeof o.seats === "number" && Number.isInteger(o.seats) && o.seats > 0 && o.seats < 256
        ? { op: "tag", bookingId: o.bookingId as string, debtor: o.debtor as Address, seats: o.seats }
        : undefined;
  }
  return undefined;
}
