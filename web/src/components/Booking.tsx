"use client";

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
  // Covered seats go after everyone who paid: they were the last ones filled.
  for (let i = 0; i < covered; i++) out.push({ state: "covered", who: b.organiser });
  while (out.length < b.seats) out.push({ state: "open" });
  return out.slice(0, b.seats);
}

function Chair() {
  return (
    <svg viewBox="0 0 40 36" aria-hidden="true">
      <path d="M9 4.5c0-1.9 1.6-3.5 3.5-3.5h15c1.9 0 3.5 1.6 3.5 3.5V19H9z" fill="var(--fill, none)" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M5 21.5c0-1.4 1.1-2.5 2.5-2.5h25c1.4 0 2.5 1.1 2.5 2.5V27H5z" fill="var(--fill, none)" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M9 27v6M31 27v6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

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
        <span>{b.venue.name}</span>
        {full ? (
          <span className={`stamp${lands ? " lands" : ""}`}>Full house</span>
        ) : (
          <span>
            {b.status === "open" ? paid : b.payers.length} of {b.seats} {b.status === "open" ? "paid" : "refunded"}
          </span>
        )}
      </div>
      <ul className="seats" aria-label="Seats">
        {seats.map((s, i) => {
          const name = s.who ? (isMe(s.who) ? "You" : nameOf(s.who)) : "open";
          const label = s.state === "open" ? "Open seat" : s.state === "covered" ? `Covered by ${s.who && isMe(s.who) ? "you" : name}` : s.state === "refunded" ? `${name}, refunded` : `${name}, paid`;
          return (
            <li key={i} className={`seat ${s.state}${s.who && isMe(s.who) ? " me" : ""}${b.status === "expired" || b.status === "cancelled" ? " refunded" : ""}`} aria-label={label} style={{ listStyle: "none" }}>
              <Chair />
              <span aria-hidden="true">{s.state === "covered" ? "covered" : name}</span>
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
      <ul className="seats" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="seat" style={{ listStyle: "none" }}>
            <Chair />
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
