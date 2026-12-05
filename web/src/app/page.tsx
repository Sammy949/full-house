"use client";

import Link from "next/link";
import { left } from "@/components/Booking";
import { SwitchButton, SwitchSheet, useIdentity } from "@/components/Identity";
import { LogoMark } from "@/components/Logo";
import { PhoneStage } from "@/components/Phone";
import { useMyBookings, type BookingSummary } from "@/lib/reads";

const TIPS = [
  "Open a booking as Nanret, then pay seats as Musa and Ada.",
  "Or connect your own wallet: you sign every payment, and you never need gas.",
  "Everything here is on QDay Aevum testnet with the tUSD8 test token.",
];

function line(b: BookingSummary, now: number) {
  if (b.status === "confirmed") return `${b.venueName} · full house`;
  if (b.status === "expired") return `${b.venueName} · expired, refunded`;
  if (b.status === "cancelled") return `${b.venueName} · cancelled, refunded`;
  return `${b.venueName} · ${b.paidSeats} of ${b.seats} paid · ${left(b.deadline - now)}`;
}

function Home() {
  const { me, setSheetOpen } = useIdentity();
  const mine = useMyBookings(me?.address);
  const now = Math.floor(Date.now() / 1000);
  return (
    <main className="app">
      <div className="app-top">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <LogoMark size={30} dither />
          <h1 className="app-title" style={{ fontSize: 22 }}>
            Full House
          </h1>
        </div>
        <SwitchButton />
      </div>
      <p className="app-status" style={{ marginTop: 14, fontSize: 15, color: "var(--ink)" }}>
        Everyone pays their own seat. The cinema is paid when it's a full house.
      </p>

      <Link href="/new" className="primary" style={{ display: "grid", placeItems: "center", textDecoration: "none" }}>
        Open a booking
      </Link>

      <h2 className="section-h">Your bookings</h2>
      {!me ? (
        <>
          <p className="notice">Choose who you are to see your bookings. Try it as Nanret, Musa or Ada, or connect your own wallet.</p>
          <button type="button" className="primary quiet" style={{ marginTop: 12 }} onClick={() => setSheetOpen(true)}>
            Choose who you are
          </button>
        </>
      ) : mine.isLoading ? (
        <div className="rows" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="row">
              <span className="who" style={{ flex: 1 }}>
                <span className="skel" style={{ display: "block", height: 14, width: "50%" }} />
                <span className="skel" style={{ display: "block", height: 12, width: "80%", marginTop: 8 }} />
              </span>
            </div>
          ))}
        </div>
      ) : mine.isError ? (
        <p className="notice bad">Couldn't read your bookings from the chain. It retries in a moment.</p>
      ) : !mine.data?.length ? (
        <p className="notice">Nothing yet. Open a booking, share the link, and everyone pays their own seat.</p>
      ) : (
        <div className="rows">
          {mine.data.map((b) => (
            <Link key={`${b.id}`} href={`/b/${b.id}`} className="row row-link">
              <span className="who">
                <b>{b.ref || `Booking ${b.id}`}</b>
                <small>{line(b, now)}</small>
              </span>
              <span className="state">{b.role === "organiser" ? "Organising" : "Seat"}</span>
            </Link>
          ))}
        </div>
      )}
      <SwitchSheet />
    </main>
  );
}

export default function Page() {
  return (
    <PhoneStage title="Cinema night, split fairly" lede="Open a group booking, share one link, and everyone pays their own seat. The cinema is paid the moment the last seat is in." tips={TIPS}>
      <Home />
    </PhoneStage>
  );
}
