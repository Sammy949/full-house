"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { parseUnits } from "viem";
import { refFromText } from "@full-house/fullhouse";
import { fmt } from "@/components/Booking";
import { AppBar } from "@/components/AppBar";
import { SwitchSheet, useIdentity } from "@/components/Identity";
import { PhoneStage } from "@/components/Phone";
import { useVenues } from "@/lib/reads";

const TIPS = [
  "Open the booking as Nanret. You pay your own seat as you open it.",
  "Then share the link: each friend pays their own seat from it.",
  "A venue links here from its own site with its number, and can add the screening and price: /new?venue=3&ref=…&price=…",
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
  // A venue's link can carry the screening and its ticket price: /new?venue=3&ref=Screen%201%2C%20Fri%207pm&price=0.10
  // The price from the venue's own link is shown fixed while that venue is chosen, so an organiser coming from the
  // venue's site can't change it by accident. An app behaviour, not an on-chain rule: anyone can edit the URL, and the
  // contract accepts any price the organiser signs (README, Honest limits).
  const linkPrice = (() => {
    const p = search.get("price");
    return p && /^\d{1,6}(\.\d{1,6})?$/.test(p) ? p : null;
  })();
  const [typedPrice, setPrice] = useState(linkPrice ?? "0.10");
  const priceLocked = linkPrice !== null && wanted !== null && chosen === wanted;
  const price = priceLocked ? linkPrice : typedPrice;
  const [ref, setRef] = useState(() => search.get("ref")?.trim().slice(0, 32) || "Screen 1, Fri 7pm");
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
      <AppBar back />
      <h1 className="app-title">Open a booking</h1>

      <div className="field">
        <span id="venue-label">Venue</span>
        {venues.isLoading ? (
          // Three rows: the venues this deployment registers (see notes/deployment.md).
          <div className="venues" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skel" style={{ height: 64, borderRadius: 14 }} />
            ))}
          </div>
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
        {priceLocked ? (
          <input name="price" value={price} readOnly aria-describedby="price-note" className="fixed" />
        ) : (
          <input name="price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" autoComplete="off" />
        )}
        <small id="price-note">
          {priceLocked && venue ? `Set by ${venue.name}. ` : ""}
          {units ? `${fmt(units * BigInt(seats))} tUSD8 for all ${seats} seats` : ""}
        </small>
      </label>

      <button type="button" className="primary" disabled={busy} onClick={open}>
        {busy ? (me?.kind === "wallet" ? "Confirm in your wallet…" : "Opening the booking…") : me ? `Open and pay my seat · ${units ? fmt(units) : "–"}` : "Choose who you are"}
      </button>
      <p className="under" style={{ minHeight: "2lh" }}>{venue ? `${venue.name} holds the seats for ${minutes(venue.holdWindow).replace(" hold", "")}. Unfilled, everyone is refunded.` : "No gas needed."}</p>
      <div className="result" aria-live="polite">{error && <p className="notice bad">{error}</p>}</div>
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
