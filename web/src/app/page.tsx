"use client";

import Link from "next/link";
import { useState } from "react";
import { left } from "@/components/Booking";
import { AppBar } from "@/components/AppBar";
import { ROLE, Sheet, SwitchSheet, useIdentity } from "@/components/Identity";
import { ScreenArt } from "@/components/ScreenArt";
import { PhoneStage } from "@/components/Phone";
import { useMyBookings, useVenues, type BookingSummary } from "@/lib/reads";

const TIPS = [
  <>
    Start where a friend would, on a venue&apos;s own site: the{" "}
    <Link href="/demo/sixth-row-cinema" className="inline-link">
      demo cinema
    </Link>
    .
  </>,
  "Or open a booking as Nanret here, then pay seats as Musa and Ada.",
  "Or connect your own wallet: you sign every payment, and you never need gas.",
  "Everything here is on QDay Aevum testnet with the tUSD8 test token.",
];

function line(b: BookingSummary, now: number) {
  if (b.status === "confirmed") return `${b.venueName} · full house`;
  if (b.status === "expired") return `${b.venueName} · expired, refunded`;
  if (b.status === "cancelled") return `${b.venueName} · cancelled, refunded`;
  return `${b.venueName} · ${b.paidSeats} of ${b.seats} paid · ${left(b.deadline - now)}`;
}

function Chevron() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="choice-chevron">
      <path d="M6 3l5 5-5 5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Choice({ title, sub, onClick, popup }: { title: string; sub: string; onClick: () => void; popup?: boolean }) {
  return (
    <button type="button" className="row row-link choice" aria-haspopup={popup ? "dialog" : undefined} onClick={onClick}>
      <span className="who">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
      <Chevron />
    </button>
  );
}

function FriendSheet({ onClose }: { onClose: () => void }) {
  const { people, choose } = useIdentity();
  const friends = people.filter((p) => ROLE[p.key] !== "Organiser");
  return (
    <Sheet title="Which friend are you?" note="Each one is a demo wallet with a little test tUSD8. You can switch any time." onClose={onClose}>
      <div className="sheet-list" role="radiogroup" aria-label="Which friend are you">
        {friends.map((p) => (
          <button key={p.key} type="button" role="radio" aria-checked={false} className="sheet-opt" onClick={() => (choose(p.key), onClose())}>
            <span>
              {p.name}
              <small>Friend · demo</small>
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

const holdText = (s: number) => (s >= 3600 ? `${Math.round(s / 3600)} h hold` : `${Math.round(s / 60)} min hold`);

/** The venue's side is read-only, so picking a venue is navigation: who you are doesn't change. */
function VenueSheet({ onClose }: { onClose: () => void }) {
  const venues = useVenues();
  const active = (venues.data ?? []).filter((v) => v.active).sort((a, b) => Number(b.id - a.id));
  return (
    <Sheet title="Which venue?" note="Demo venues on testnet. Each one's page shows its bookings, its payouts and a link for its own site." onClose={onClose}>
      {venues.isError ? (
        <p className="notice bad">Couldn't load the venues. It retries in a moment.</p>
      ) : (
        <div className="sheet-list" aria-busy={venues.isLoading || undefined}>
          {venues.isLoading
            ? [0, 1, 2].map((i) => <span key={i} className="sheet-opt" style={{ pointerEvents: "none" }} aria-hidden="true" />)
            : active.map((v) => (
                <Link key={`${v.id}`} href={`/venue/${v.id}`} className="sheet-opt sheet-link">
                  <span>
                    {v.name}
                    <small>
                      {holdText(v.holdWindow)}
                      {v.allowBackstop ? " · organisers can cover seats" : ""}
                    </small>
                  </span>
                  <Chevron />
                </Link>
              ))}
        </div>
      )}
      <div className="center" style={{ marginTop: 8 }}>
        <Link href="/demo/sixth-row-cinema" className="textlink">
          See a venue&apos;s own site (demo cinema)
        </Link>
      </div>
    </Sheet>
  );
}

/** Before anyone is chosen: what are you here to do? Organising makes you Nanret; paying asks which friend; a venue opens its page. */
function Welcome() {
  const { people, choose } = useIdentity();
  const [friends, setFriends] = useState(false);
  const [venues, setVenues] = useState(false);
  const organiser = people.find((p) => ROLE[p.key] === "Organiser");
  return (
    <main className="app home-empty">
      <ScreenArt />
      <AppBar />
      <h1 className="app-title">Everyone pays their own seat.</h1>
      <p className="app-status">The cinema is paid when it's a full house.</p>
      <h2 className="section-h" style={{ marginTop: "auto" }}>What are you here to do?</h2>
      <div className="rows">
        {organiser && <Choice title="Organise a night out" sub={`You'll be ${organiser.name}, a demo organiser. Open a booking and share it.`} onClick={() => choose(organiser.key)} />}
        {people.length > 1 && <Choice title="Pay my seat" sub="Pick which friend you are, then pay a seat on a booking." onClick={() => setFriends(true)} popup />}
        <Choice title="Run a venue" sub="See bookings and payouts, and get a link for your site." onClick={() => setVenues(true)} popup />
      </div>
      <div className="center" style={{ marginTop: 8 }}>
        <button type="button" className="textlink" onClick={() => choose("wallet")}>
          {people.length ? "Use my own wallet instead" : "Connect your wallet"}
        </button>
      </div>
      {friends && <FriendSheet onClose={() => setFriends(false)} />}
      {venues && <VenueSheet onClose={() => setVenues(false)} />}
      <SwitchSheet />
    </main>
  );
}

function Home() {
  const { me, ready } = useIdentity();
  const mine = useMyBookings(me?.address);
  const now = Math.floor(Date.now() / 1000);
  if (ready && !me) return <Welcome />;
  return (
    <main className="app">
      <AppBar />
      <h1 className="app-title">Everyone pays their own seat.</h1>
      <p className="app-status">The cinema is paid when it's a full house.</p>
      {/* Until who you were last time is known, nothing below the title, so neither screen flashes. */}
      {me && (
        <>
          <Link href="/new" className="primary" style={{ display: "grid", placeItems: "center", textDecoration: "none" }}>
            Open a booking
          </Link>

          <h2 className="section-h">Your bookings</h2>
          {mine.isLoading ? (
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
        </>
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
