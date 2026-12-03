/**
 * Plain-language reasons for FullHouse reverts and the tUSD8 (FiatToken v2.2) revert strings a payment can hit.
 * Every message says what happened and, where there is one, what to do next. "Nothing was charged" is only
 * said where it is true: a reverted transaction moves no tokens.
 */
const fullHouseErrors: Record<string, string> = {
  ZeroAddress: "An address in this request is empty.",
  BadHoldWindow: "The hold window must be between 1 minute and 24 hours.",
  BadName: "The venue name must be 1 to 64 characters.",
  NotVenueAdmin: "Only the venue's admin can change it.",
  UnknownVenue: "That venue doesn't exist.",
  VenueInactive: "That venue isn't taking bookings right now.",
  BadSeats: "A booking needs 2 to 16 seats.",
  ZeroPrice: "The seat price must be more than zero.",
  NotOpen: "This booking is no longer open.",
  DeadlinePassed: "Time ran out on this booking. Nothing was charged.",
  DeadlineNotReached: "This booking hasn't reached its deadline yet.",
  AlreadyPaid: "This address has already paid a seat in this booking.",
  Full: "Every seat in this booking is already paid.",
  NothingToCancel: "This address has no seat to cancel in this booking.",
  NotOrganiser: "Only the organiser can do that.",
  OrganiserMustCancelBooking: "The organiser can't cancel just their own seat. Cancel the whole booking instead.",
  BackstopNotAllowed: "This venue doesn't let the organiser cover missing seats.",
  NotBackstopped: "The organiser hasn't covered any seats in this booking.",
  TooManyIouSeats: "That's more seats than the organiser covered and hasn't already tagged.",
  BadDebtor: "That address can't be tagged as owing for this booking.",
  NoIou: "This address doesn't owe anything on this booking.",
  NothingToClaim: "There's no refund waiting for this address.",
  ActionExpired: "That signed request expired before it was sent. Nothing changed. Sign again.",
  BadActionSignature: "The signature doesn't match this request. Nothing changed. Sign again.",
  BadActionParams: "That request has fields it shouldn't. Nothing changed.",
  BookingMismatch: "That signature is for a different booking. Nothing changed.",
  InvalidAccountNonce: "That signed request was already used, or a newer one replaced it. Sign again.",
  ReentrancyGuardReentrantCall: "The contract refused a nested call.",
  SafeERC20FailedOperation: "The token transfer failed.",
};

/** The message for a FullHouse custom error name, if it is one. */
export function explainFullHouseError(errorName: string | undefined): string | undefined {
  return errorName ? fullHouseErrors[errorName] : undefined;
}

/** The message for a tUSD8 revert string (FiatToken v2.2), if it is a known one. */
export function explainTokenRevert(reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  if (/authorization is expired/i.test(reason)) return "Your signature expired before it was sent. Nothing was charged. Sign again.";
  if (/authorization is not yet valid/i.test(reason)) return "Your signature isn't valid yet. Check your device clock and sign again.";
  if (/authorization is used or canceled/i.test(reason)) return "That signature was already used. Nothing more was charged.";
  if (/invalid signature/i.test(reason)) return "The signature doesn't match this payment. Nothing was charged. Sign again.";
  if (/exceeds balance/i.test(reason)) return "Not enough tUSD8 in that wallet. Nothing was charged.";
  if (/blacklisted/i.test(reason)) return "The token issuer has blocked one of the addresses in this payment.";
  if (/paused/i.test(reason)) return "The token issuer has paused tUSD8 transfers. Try again later.";
  if (/caller must be the payee/i.test(reason)) return "This payment must be sent to FullHouse itself.";
  return undefined;
}
