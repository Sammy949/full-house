"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Address, PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { BookingStatus, fullHouseAbi, fullHouseDeployment, refToText } from "@full-house/fullhouse";
import { useNetwork } from "./network";

export type Status = "open" | "confirmed" | "expired" | "cancelled";
const STATUS: Record<number, Status> = { [BookingStatus.Open]: "open", [BookingStatus.Confirmed]: "confirmed", [BookingStatus.Expired]: "expired", [BookingStatus.Cancelled]: "cancelled" };

export interface Venue {
  id: bigint;
  name: string;
  holdWindow: number;
  allowBackstop: boolean;
  active: boolean;
  payout: Address;
}

export interface BookingView {
  id: bigint;
  venue: Venue;
  organiser: Address;
  seatPrice: bigint;
  seats: number;
  paidSeats: number;
  backstopSeats: number;
  iouSeats: number;
  allowBackstop: boolean;
  status: Status;
  deadline: number;
  ref: string;
  payers: { address: Address; held: number }[];
  /** Debts on this booking for the addresses we know about (demo people, you, people you tagged here). */
  ious: { address: Address; owed: bigint; assigned: bigint }[];
  /** Chain time minus this device's clock, in seconds, when this was read. */
  clockSkew: number;
  me?: { held: number; balance: bigint; refundCredit: bigint };
}

const TAGGED = "fh.tagged";
export function rememberTagged(a: Address) {
  const list = new Set<string>(JSON.parse(localStorage.getItem(TAGGED) ?? "[]"));
  list.add(a.toLowerCase());
  localStorage.setItem(TAGGED, JSON.stringify([...list].slice(-50)));
}
function tagged(): Address[] {
  try {
    return JSON.parse(localStorage.getItem(TAGGED) ?? "[]");
  } catch {
    return [];
  }
}

async function readVenue(client: PublicClient, fh: Address, id: bigint): Promise<Venue> {
  const v = await client.readContract({ address: fh, abi: fullHouseAbi, functionName: "getVenue", args: [id] });
  return { id, name: v.name, holdWindow: Number(v.holdWindow), allowBackstop: v.allowBackstop, active: v.active, payout: v.payout };
}

async function readBooking(client: PublicClient, fh: Address, id: bigint, me: Address | undefined, known: Address[]): Promise<BookingView | null> {
  const r = (functionName: string, args: unknown[]) => client.readContract({ address: fh, abi: fullHouseAbi, functionName, args } as never) as Promise<never>;
  const [b, payers, block] = await Promise.all([r("getBooking", [id]) as Promise<any>, r("payersOf", [id]) as Promise<Address[]>, client.getBlock()]);
  if (!b || Number(b.status) === BookingStatus.None) return null;
  const venue = await readVenue(client, fh, b.venueId);
  const held = await Promise.all(payers.map((p) => r("seatsHeld", [id, p]) as Promise<number>));
  const lower = new Set<string>();
  const watch = [...known, ...tagged(), ...(me ? [me] : [])].filter((a) => {
    const k = a.toLowerCase();
    if (lower.has(k) || k === b.organiser.toLowerCase()) return false;
    lower.add(k);
    return true;
  });
  const ious = Number(b.backstopSeats) > 0
    ? (await Promise.all(watch.map(async (a) => ({ address: a, owed: (await r("iou", [id, a])) as bigint, assigned: (await r("iouAssigned", [id, a])) as bigint })))).filter((x) => x.assigned > 0n)
    : [];
  let mine: BookingView["me"];
  if (me) {
    const [h, balance, refundCredit] = await Promise.all([
      r("seatsHeld", [id, me]) as Promise<number>,
      client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [me] }),
      r("refundCredit", [me]) as Promise<bigint>,
    ]);
    mine = { held: Number(h), balance, refundCredit };
  }
  return {
    id,
    venue,
    organiser: b.organiser,
    seatPrice: BigInt(b.seatPrice),
    seats: Number(b.seats),
    paidSeats: Number(b.paidSeats),
    backstopSeats: Number(b.backstopSeats),
    iouSeats: Number(b.iouSeats),
    allowBackstop: b.allowBackstop,
    status: STATUS[Number(b.status)] ?? "open",
    deadline: Number(b.deadline),
    ref: refToText(b.ref),
    payers: payers.map((address, i) => ({ address, held: Number(held[i]) })),
    ious,
    clockSkew: Number(block.timestamp) - Date.now() / 1000,
    me: mine,
  };
}

export function useBooking(id: bigint | undefined, me: Address | undefined, known: Address[]) {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  return useQuery({
    queryKey: ["booking", net.chain.id, id?.toString(), me, known.join()],
    queryFn: () => readBooking(client!, net.fullHouse!, id!, me, known),
    enabled: !!client && !!net.fullHouse && id !== undefined,
    refetchInterval: 4000,
    // Switching who you are changes the key; keep showing the booking while the new view loads.
    placeholderData: keepPreviousData,
  });
}

export function useVenues() {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  return useQuery({
    queryKey: ["venues", net.chain.id],
    queryFn: async () => {
      const n = await client!.readContract({ address: net.fullHouse!, abi: fullHouseAbi, functionName: "venueCount" });
      const ids = Array.from({ length: Number(n) }, (_, i) => BigInt(i + 1));
      return Promise.all(ids.map((id) => readVenue(client!, net.fullHouse!, id)));
    },
    enabled: !!client && !!net.fullHouse,
    staleTime: 60_000,
  });
}

export interface BookingSummary {
  id: bigint;
  venueName: string;
  ref: string;
  seats: number;
  paidSeats: number;
  status: Status;
  deadline: number;
  organiser: Address;
  role: "organiser" | "seat";
}

/** The newest bookings you organise or hold a seat in (scans the last 40 bookings; no log queries needed). */
export function useMyBookings(me: Address | undefined) {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  return useQuery({
    queryKey: ["mine", net.chain.id, me],
    queryFn: async (): Promise<BookingSummary[]> => {
      const fh = net.fullHouse!;
      const n = Number(await client!.readContract({ address: fh, abi: fullHouseAbi, functionName: "bookingCount" }));
      const ids = Array.from({ length: Math.min(40, n) }, (_, i) => BigInt(n - i));
      const venues = new Map<string, string>();
      const rows = await Promise.all(
        ids.map(async (id) => {
          const [b, held, payers] = await Promise.all([
            client!.readContract({ address: fh, abi: fullHouseAbi, functionName: "getBooking", args: [id] }),
            client!.readContract({ address: fh, abi: fullHouseAbi, functionName: "seatsHeld", args: [id, me!] }),
            client!.readContract({ address: fh, abi: fullHouseAbi, functionName: "payersOf", args: [id] }),
          ]);
          const organiser = b.organiser.toLowerCase() === me!.toLowerCase();
          const wasPayer = payers.some((p) => p.toLowerCase() === me!.toLowerCase());
          if (!organiser && Number(held) === 0 && !wasPayer) return null;
          return { id, b, role: organiser ? ("organiser" as const) : ("seat" as const) };
        }),
      );
      const out: BookingSummary[] = [];
      for (const row of rows) {
        // Cancelled bookings are left out: everyone was refunded and there is nothing to do on them. Each still opens by its link.
        if (!row || STATUS[Number(row.b.status)] === "cancelled") continue;
        const key = row.b.venueId.toString();
        if (!venues.has(key)) venues.set(key, (await readVenue(client!, fh, row.b.venueId)).name);
        out.push({ id: row.id, venueName: venues.get(key)!, ref: refToText(row.b.ref), seats: Number(row.b.seats), paidSeats: Number(row.b.paidSeats), status: STATUS[Number(row.b.status)] ?? "open", deadline: Number(row.b.deadline), organiser: row.b.organiser, role: row.role });
      }
      return out;
    },
    enabled: !!client && !!net.fullHouse && !!me,
    refetchInterval: 8000,
  });
}

/** Seconds left until `deadline` on the chain's clock, ticking every second. */
export function useSecondsLeft(deadline: number | undefined, clockSkew: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (deadline === undefined) return undefined;
  return Math.max(0, Math.floor(deadline - (now / 1000 + clockSkew)));
}

export interface VenueBooking {
  id: bigint;
  ref: string;
  seats: number;
  paidSeats: number;
  seatPrice: bigint;
  status: Status;
  deadline: number;
}

/** The newest bookings at one venue (scans the last 40 bookings, newest first; no log queries needed). */
export function useVenueBookings(venueId: bigint | undefined) {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  return useQuery({
    queryKey: ["venue-bookings", net.chain.id, venueId?.toString()],
    queryFn: async (): Promise<VenueBooking[]> => {
      const fh = net.fullHouse!;
      const n = Number(await client!.readContract({ address: fh, abi: fullHouseAbi, functionName: "bookingCount" }));
      const ids = Array.from({ length: Math.min(40, n) }, (_, i) => BigInt(n - i));
      const all = await Promise.all(ids.map((id) => client!.readContract({ address: fh, abi: fullHouseAbi, functionName: "getBooking", args: [id] }).then((b) => ({ id, b }))));
      return all
        .filter(({ b }) => b.venueId === venueId)
        .map(({ id, b }) => ({ id, ref: refToText(b.ref), seats: Number(b.seats), paidSeats: Number(b.paidSeats), seatPrice: BigInt(b.seatPrice), status: STATUS[Number(b.status)] ?? "open", deadline: Number(b.deadline) }));
    },
    enabled: !!client && !!net.fullHouse && venueId !== undefined,
    refetchInterval: 10_000,
  });
}

const confirmedEvent = fullHouseAbi.find((x) => x.type === "event" && x.name === "BookingConfirmed") as Extract<(typeof fullHouseAbi)[number], { type: "event"; name: "BookingConfirmed" }>;
const PAYOUT_CACHE = "fh.payoutTx";

/**
 * The transaction that paid the venue for a confirmed booking. The contract doesn't store it, and Aevum serves at
 * most 1,000 blocks of logs per request, so: a booking can only confirm between its creation (deadline minus the
 * hold window) and its deadline. Turn those two times into block numbers from the chain's average block time,
 * check the bounds with two historical reads (widen if the estimate missed), then read BookingConfirmed for this
 * booking in that window. A few calls per booking; the answer never changes, so it's kept in localStorage.
 */
async function findPayoutTx(client: PublicClient, fh: Address, deployBlock: bigint, id: bigint, deadline: number, holdWindow: number): Promise<`0x${string}` | null> {
  const head = await client.getBlock();
  const deploy = await client.getBlock({ blockNumber: deployBlock });
  const perBlock = Number(head.timestamp - deploy.timestamp) / Number(head.number - deploy.number);
  const at = (ts: number) => head.number - BigInt(Math.round((Number(head.timestamp) - ts) / perBlock));
  const clamp = (b: bigint) => (b < deployBlock ? deployBlock : b > head.number ? head.number : b);
  const statusAt = async (blockNumber: bigint) => Number((await client.readContract({ address: fh, abi: fullHouseAbi, functionName: "getBooking", args: [id], blockNumber })).status);
  let margin = 300n;
  let lo = 0n;
  let hi = 0n;
  for (let tries = 0; ; tries++) {
    lo = clamp(at(deadline - holdWindow) - margin);
    hi = clamp(at(deadline) + margin);
    const [a, b] = await Promise.all([statusAt(lo), statusAt(hi)]);
    if (a !== BookingStatus.Confirmed && b === BookingStatus.Confirmed) break;
    if (tries >= 4 || (lo === deployBlock && hi === head.number)) return null;
    margin *= 4n;
  }
  const chunks: [bigint, bigint][] = [];
  for (let s = lo; s <= hi; s += 1000n) chunks.push([s, s + 999n > hi ? hi : s + 999n]);
  const logs = (await Promise.all(chunks.map(([fromBlock, toBlock]) => client.getLogs({ address: fh, event: confirmedEvent, args: { bookingId: id }, fromBlock, toBlock })))).flat();
  return logs[0]?.transactionHash ?? null;
}

export function usePayoutTx(id: bigint, deadline: number, holdWindow: number, enabled: boolean) {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  return useQuery({
    queryKey: ["payout-tx", net.chain.id, id.toString()],
    queryFn: async () => {
      const key = `${PAYOUT_CACHE}.${net.chain.id}.${id}`;
      const cached = localStorage.getItem(key);
      if (cached) return cached as `0x${string}`;
      const hash = await findPayoutTx(client!, net.fullHouse!, net.deployBlock ?? fullHouseDeployment(net.chain.id)?.deployBlock ?? 0n, id, deadline, holdWindow);
      if (hash) localStorage.setItem(key, hash);
      return hash;
    },
    enabled: enabled && !!client && !!net.fullHouse && net.hasExplorer,
    staleTime: Infinity,
    retry: 1,
  });
}

/** One venue, read straight from the contract. */
export function useVenue(id: bigint | undefined) {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  return useQuery({
    queryKey: ["venue", net.chain.id, id?.toString()],
    queryFn: async () => {
      const n = await client!.readContract({ address: net.fullHouse!, abi: fullHouseAbi, functionName: "venueCount" });
      if (id! < 1n || id! > n) return null;
      return readVenue(client!, net.fullHouse!, id!);
    },
    enabled: !!client && !!net.fullHouse && id !== undefined,
    staleTime: 60_000,
  });
}
