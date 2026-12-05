"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { parseUnits } from "viem";
import { refFromText } from "@full-house/fullhouse";
import { fmt } from "@/components/Booking";
import { SwitchButton, SwitchSheet, useIdentity } from "@/components/Identity";
import { PhoneStage } from "@/components/Phone";
import { useVenues } from "@/lib/reads";

const TIPS = [
  "Open the booking as Nanret. You pay your own seat as you open it.",
  "Then share the link: each friend pays their own seat from it.",
  "A venue can link here with its own id, e.g. /new?venue=3, as a \"Book as a group\" button.",
];

function minutes(s: number) {
  return s >= 3600 ? `${Math.round(s / 3600)} h hold` : `${Math.round(s / 60)} min hold`;
}

function NewBooking() {
  const router = useRouter();
  const search = useSearchParams();
  const { me, act, setSheetOpen } = useIdentity();
  const venues = useVenues();
  const active = useMemo(() => (venues.data ?? []).filter((v) => v.active).sort((a, b) => Number(b.id - a.id)), [venues.data]);
  const wanted = search.get("venue");
  const [venueId, setVenueId] = useState<string | null>(null);
  const chosen = venueId ?? (wanted && active.some((v) => `${v.id}` === wanted) ? wanted : active[0] ? `${active[0].id}` : null);
  const venue = active.find((v) => `${v.id}` === chosen);
  const [seats, setSeats] = useState(4);
  const [price, setPrice] = useState("0.10");
  const [ref, setRef] = useState("Screen 1, Fri 7pm");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  let units: bigint | null = null;
  try {
    units = /^\d*\.?\d{0,6}$/.test(price) && price !== "" && price !== "." ? parseUnits(price, 6) : null;
  } catch {
    units = null;
  }
  const refBytes = new TextEncoder().encode(ref.trim()).length;
  const problem = !venue ? "Choose a venue." : !units || units < 10_000n ? "The seat price must be at least 0.01 tUSD8." : refBytes === 0 ? "Add a name for the booking." : refBytes > 32 ? "Keep the name to 32 characters." : null;

  async function open() {
    if (!me) return setSheetOpen(true);
    if (problem || !venue || !units) return setError(problem);
    setBusy(true);
    setError(null);
    const r = await act({ op: "create", venueId: `${venue.id}`, seatPrice: `${units}`, seats, ref: refFromText(ref.trim()) });
    setBusy(false);
    if (r.ok && r.bookingId) router.push(`/b/${r.bookingId}`);
    else if (r.ok) setError(r.message ?? "Sent. Find it under Your bookings in a moment.");
    else setError(r.message ?? "Couldn't open the booking. Nothing was charged.");
  }

  return (
    <main className="app">
      <Link href="/" className="back">
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M10 3L5 8l5 5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Your bookings
      </Link>
      <div className="app-top">
        <h1 className="app-title">Open a booking</h1>
        <SwitchButton />
      </div>

      <div className="field">
        <span id="venue-label">Venue</span>
        {venues.isLoading ? (
          <div className="skel" style={{ height: 60 }} />
        ) : venues.isError ? (
          <p className="notice bad">Couldn't load the venues. It retries in a moment.</p>
        ) : (
          <div className="venues" role="radiogroup" aria-labelledby="venue-label">
            {active.map((v) => (
              <button key={`${v.id}`} type="button" role="radio" aria-checked={`${v.id}` === chosen} className="venue-opt" onClick={() => setVenueId(`${v.id}`)}>
                <span>
                  {v.name}
                  <small>
                    {minutes(v.holdWindow)}
                    {v.allowBackstop ? " · you can cover missing seats" : ""}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <label className="field">
        <span>Name</span>
        <input name="ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Screen 1, Fri 7pm…" autoComplete="off" maxLength={32} />
        <small>What the venue holds for you: a screening, a table, a time.</small>
      </label>

      <div className="field">
        <span>Seats</span>
        <div className="stepper">
          <button type="button" aria-label="Fewer seats" disabled={seats <= 2} onClick={() => setSeats(seats - 1)}>
            −
          </button>
          <output aria-live="polite">{seats}</output>
          <button type="button" aria-label="More seats" disabled={seats >= 8} onClick={() => setSeats(seats + 1)}>
            +
          </button>
        </div>
      </div>

      <label className="field">
        <span>Price per seat (tUSD8)</span>
        <input name="price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" autoComplete="off" />
        {units && <small>{fmt(units * BigInt(seats))} tUSD8 for all {seats} seats</small>}
      </label>

      <div aria-live="polite">{error && <p className="notice bad">{error}</p>}</div>
      <button type="button" className="primary" disabled={busy} onClick={open}>
        {busy ? (me?.kind === "wallet" ? "Confirm in your wallet…" : "Opening the booking…") : me ? `Open and pay my seat · ${units ? fmt(units) : "–"}` : "Choose who you are"}
      </button>
      <p className="under">{venue ? `${venue.name} holds the seats for ${minutes(venue.holdWindow).replace(" hold", "")}. Unfilled, everyone is refunded.` : "No gas needed."}</p>
      <SwitchSheet />
    </main>
  );
}

export default function NewPage() {
  return (
    <PhoneStage title="Open a booking" lede="Pick the screening, set the seats, pay your own. Then share the link." tips={TIPS}>
      <Suspense>
        <NewBooking />
      </Suspense>
    </PhoneStage>
  );
}
