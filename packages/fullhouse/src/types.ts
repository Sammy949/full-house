import type { Address, Hex } from "viem";

/** Booking.status, in contract order. */
export const BookingStatus = { None: 0, Open: 1, Confirmed: 2, Expired: 3, Cancelled: 4 } as const;
export type BookingStatus = (typeof BookingStatus)[keyof typeof BookingStatus];

/** Action.kind, in contract order. */
export const ActionKind = { CancelSeat: 0, CancelBooking: 1, AssignIou: 2 } as const;
export type ActionKind = (typeof ActionKind)[keyof typeof ActionKind];

/** FullHouse.Auth: an EIP-3009 ReceiveWithAuthorization, minus `to`, `value` and `nonce` (the contract derives them). */
export interface Auth {
  from: Address;
  validAfter: bigint;
  validBefore: bigint;
  v: number;
  r: Hex;
  s: Hex;
}

/** FullHouse.Action: a signed cancel or IOU tag that anyone (usually the relayer) can submit. */
export interface Action {
  kind: ActionKind;
  bookingId: bigint;
  bookingHash: Hex;
  signer: Address;
  /** AssignIou only; zero address otherwise. */
  debtor: Address;
  /** AssignIou only; 0 otherwise. */
  seats: number;
  /** The signer's next sequential nonce: `nonces(signer)`. */
  nonce: bigint;
  deadline: bigint;
}
