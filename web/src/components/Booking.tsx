"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { Address } from "viem";
import type { BookingView, Status } from "@/lib/reads";

export const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(2);

export function left(s: number) {
  if (s <= 0) return "hold has ended";
  if (s < 60) return `hold ends in ${s} s`;
  const m = Math.ceil(s / 60);
  return m < 90 ? `hold ends in ${m} min` : `hold ends in ${Math.round(m / 60)} h`;
}

export type SeatState = "paid" | "covered" | "open" | "refunded";
export interface Seat {
  state: SeatState;
  who?: Address;
  /** For a covered seat: the friend tagged to pay the organiser back for it, if any. */
  debtor?: Address;
}

/** Seats in order: each payer's paid seat, then the organiser's covered ones, then the open seats. */
export function seatsOf(b: BookingView): Seat[] {
  const out: Seat[] = [];
  const refunded = b.status === "expired" || b.status === "cancelled";
  let covered = 0;
  for (const p of b.payers) {
    if (refunded) {
      out.push({ state: "refunded", who: p.address });
      continue;
    }
    const isOrg = p.address.toLowerCase() === b.organiser.toLowerCase();
    if (isOrg) covered = b.backstopSeats;
    for (let i = 0; i < p.held - (isOrg ? covered : 0); i++) out.push({ state: "paid", who: p.address });
  }
  // Covered seats go after everyone who paid: they were the last ones filled. Tagged ones carry their debtor
  // (iouAssigned / seatPrice seats each), so the seat can show who owes for it.
  const debtors = b.ious.flatMap((x) => Array.from({ length: b.seatPrice > 0n ? Number(x.assigned / b.seatPrice) : 0 }, () => x.address));
  for (let i = 0; i < covered; i++) out.push({ state: "covered", who: b.organiser, debtor: debtors[i] });
  while (out.length < b.seats) out.push({ state: "open" });
  return out.slice(0, b.seats);
}

/** A cinema seat, front on: tall back, two armrests, the cushion. Fill comes from --fill (paid, covered). */
export function CinemaSeat() {
  return (
    <svg viewBox="0 0 40 36" aria-hidden="true">
      <rect x="8.5" y="1.5" width="23" height="21" rx="6" fill="var(--fill, none)" stroke="currentColor" strokeWidth="1.6" />
      <rect x="2.5" y="15" width="6" height="16" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="31.5" y="15" width="6" height="16" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="8.5" y="24" width="23" height="7" rx="2.5" fill="var(--fill, none)" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5.5 31v3.5M34.5 31v3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** The chain doesn't store a venue's kind, so the "Screen" label goes by its name: only cinemas have one. */
export const isCinema = (name: string) => /\b(cinema|cinemas|movies?|film|theatre|theater)\b/i.test(name);

const STATUS_LINE: Record<Status, string> = { open: "", confirmed: "Cinema paid in full", expired: "Hold ran out. Everyone was refunded.", cancelled: "Cancelled. Everyone was refunded." };

export function BookingCard({ b, secondsLeft, nameOf, isMe }: { b: BookingView; secondsLeft: number; nameOf: (a?: Address) => string; isMe: (a?: Address) => boolean }) {
  const seats = seatsOf(b);
  const full = b.status === "confirmed";
  // The stamp lands only when you watch the booking fill, not every time you open a confirmed one.
  const seen = useRef<Status | null>(null);
  const lands = full && seen.current === "open";
  useEffect(() => {
    seen.current = b.status;
  }, [b.status]);
  const paid = b.status === "open" ? b.paidSeats : b.seats;
  const venueLine = b.status === "confirmed" ? `${b.venue.name} was paid in full` : STATUS_LINE[b.status];
  return (
    <section className="card" aria-label="Booking">
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <defs>
          <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" fill="rgb(212 178 124 / 0.12)" />
            <line x1="0" y1="0" x2="0" y2="4" stroke="rgb(212 178 124 / 0.6)" strokeWidth="1.5" />
          </pattern>
        </defs>
      </svg>
      <div className="card-top">
        <span>
          <Link href={`/venue/${b.venue.id}`} className="venue-link">
            {b.venue.name}
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 3l5 5-5 5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
        </span>
        <span>
          {b.status === "confirmed" ? b.seats : b.status === "open" ? paid : b.payers.length} of {b.seats} {b.status === "expired" || b.status === "cancelled" ? "refunded" : "paid"}
        </span>
      </div>
      <div className="theatre">
        <div className="screen" aria-hidden="true" />
        {full ? <span className={`stamp${lands ? " lands" : ""}`}>Full house</span> : isCinema(b.venue.name) && <span className="screen-label" aria-hidden="true">Screen</span>}
      </div>
      <ul className="seats" aria-label="Seats">
        {seats.map((s, i) => {
          const name = s.who ? (isMe(s.who) ? "You" : nameOf(s.who)) : "open";
          // A covered seat shows who owes for it once tagged; until then it reads "covered".
          const label = s.state === "open" ? "Open seat" : s.state === "covered" ? `Covered by ${s.who && isMe(s.who) ? "you" : name}${s.debtor ? `, ${isMe(s.debtor) ? "you owe" : `${nameOf(s.debtor)} owes`} for it` : ""}` : s.state === "refunded" ? `${name}, refunded` : `${name}, paid`;
          return (
            <li key={i} className={`seat ${s.state}${s.who && isMe(s.who) ? " me" : ""}${b.status === "expired" || b.status === "cancelled" ? " refunded" : ""}`} aria-label={label} style={{ listStyle: "none" }}>
              <CinemaSeat />
              <small className="seat-no" aria-hidden="true">A{i + 1}</small>
              <span aria-hidden="true">{s.state === "covered" ? (s.debtor ? (isMe(s.debtor) ? "You" : nameOf(s.debtor)) : "covered") : name}</span>
            </li>
          );
        })}
      </ul>
      <div className="money">
        <span className="total">{fmt(b.seatPrice * BigInt(b.seats))}</span>
        <span className="unit">tUSD8</span>
      </div>
      <p className={`card-line${b.status === "open" && secondsLeft < 120 ? " urgent" : ""}`}>
        {b.status === "open" ? `${fmt(b.seatPrice)} a seat · ${left(secondsLeft)}` : venueLine}
      </p>
    </section>
  );
}

/** The card's own layout with placeholder text, so it is exactly as tall as a 4-seat card (one seat row). */
export function CardSkeleton() {
  return (
    <section className="card loading" aria-busy="true" aria-label="Loading the booking">
      <div className="card-top" aria-hidden="true">
        <span className="skel-text">Sixth Row Cinema</span>
        <span className="skel-text">0 of 4 paid</span>
      </div>
      <div className="theatre" aria-hidden="true">
        <div className="screen" />
      </div>
      <ul className="seats" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="seat" style={{ listStyle: "none" }}>
            <CinemaSeat />
            <small className="seat-no">A{i + 1}</small>
            <span className="skel-text">open</span>
          </li>
        ))}
      </ul>
      <div className="money" aria-hidden="true">
        <span className="total skel-text">0.40</span>
        <span className="unit skel-text">tUSD8</span>
      </div>
      <p className="card-line" aria-hidden="true">
        <span className="skel-text">0.10 a seat · hold ends in 10 min</span>
      </p>
    </section>
  );
}
