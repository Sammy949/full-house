/**
 * Each demo venue's listed seat price, in tUSD8 base units (6 decimals). An APP SETTING, not an on-chain rule:
 * FullHouse lets the organiser choose the price when opening a booking. The venue page uses this to flag bookings
 * that differ, and venues' links pass it as ?price=. Keyed by venue number on Aevum testnet (and `make fork`).
 */
const LISTED: Record<string, bigint> = {
  "1": 100_000n, // The Corner Table
  "2": 100_000n, // Last-Minute Escape Room
  "3": 100_000n, // Sixth Row Cinema
};

export function listedPrice(venueId: bigint | string | undefined): bigint | undefined {
  return venueId === undefined ? undefined : LISTED[`${venueId}`];
}
