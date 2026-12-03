import { parseSignature, type Address, type Hex } from "viem";
import { receiveWithAuthorizationTypes, tusd8Domain } from "@aevum-kit/aevum";
import type { Action, Auth } from "./types";

/** EIP-712 domain of FullHouse's signed actions. */
export function fullHouseDomain(chainId: number, fullHouse: Address) {
  return { name: "FullHouse", version: "1", chainId, verifyingContract: fullHouse } as const;
}

export const actionTypes = {
  Action: [
    { name: "kind", type: "uint8" },
    { name: "bookingId", type: "uint256" },
    { name: "bookingHash", type: "bytes32" },
    { name: "signer", type: "address" },
    { name: "debtor", type: "address" },
    { name: "seats", type: "uint8" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface PaymentMessage {
  from: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  /** Read it from FullHouse: createNonce, seatNonce, coverNonce or iouNonce. */
  nonce: Hex;
}

/**
 * The tUSD8 ReceiveWithAuthorization a payer signs for any FullHouse payment (open a booking, pay a seat,
 * cover the rest, settle an IOU). `to` is always the FullHouse contract. Pass the result to `signTypedData`.
 */
export function paymentTypedData(chainId: number, token: Address, fullHouse: Address, m: PaymentMessage) {
  return {
    domain: tusd8Domain(chainId, token),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization" as const,
    message: { from: m.from, to: fullHouse, value: m.value, validAfter: m.validAfter, validBefore: m.validBefore, nonce: m.nonce },
  };
}

/** A signed Action, ready for `signTypedData`. */
export function actionTypedData(chainId: number, fullHouse: Address, action: Action) {
  return {
    domain: fullHouseDomain(chainId, fullHouse),
    types: actionTypes,
    primaryType: "Action" as const,
    message: action,
  };
}

/** Turns a 65-byte payment signature into the contract's Auth struct. */
export function toAuth(from: Address, validAfter: bigint, validBefore: bigint, signature: Hex): Auth {
  const { v, r, s, yParity } = parseSignature(signature);
  return { from, validAfter, validBefore, v: v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s };
}
