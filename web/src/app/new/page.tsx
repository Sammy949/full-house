"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { parseUnits } from "viem";
import { refFromText, refToText } from "@full-house/fullhouse";
import { CinemaSeat, fmt, isCinema } from "@/components/Booking";
import { AppBar } from "@/components/AppBar";
import { ROLE, SwitchSheet, useIdentity } from "@/components/Identity";
import { PhoneStage } from "@/components/Phone";
import { useSeedNewBooking, useVenues, type Venue } from "@/lib/reads";

/**
 * Two pages in one route.
 * - From the app: a form. Pick a venue, name the booking, set seats and price.
 * - From a venue's link (/new?venue=3&ref=…&price=…): a checkout. The venue has chosen the screening and the price;
 *   you choose how many of you are going and who's paying. Without `ref` (the venue's general link) you also say
 *   what you're booking.
 * The price from a link is shown fixed. An app behaviour, not an on-chain rule: anyone can edit the URL, and the
 * contract accepts any price the organiser signs (README, Honest limits).
 */

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;
interface VenueLink {
  venue: string | null;
  ref: string | null;
  price: string | null;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null;
function parseLink(sp: { [key: string]: string | string[] | undefined }): VenueLink {
  const venue = one(sp.venue);
  const price = one(sp.price);
  return {
    venue: venue && /^\d{1,6}$/.test(venue) ? venue : null,
    ref: one(sp.ref)?.slice(0, 32) ?? null,
    price: price && /^\d{1,6}(\.\d{1,6})?$/.test(price) ? price : null,
  };
}

const TIPS = [
  "Open the booking as Nanret. You pay your own seat as you open it.",
  "Then share the link: each friend pays their own seat from it.",
  "A venue links here from its own site with its number, and can add the screening and price: /new?venue=3&ref=…&price=…",
];
const CHECKOUT_TIPS = [
  "You pay your own seat as you open the booking. Each friend pays theirs from the link you share.",
  "If every seat isn't paid before the hold ends, everyone is refunded.",
  "No gas needed: Full House's relayer sends every transaction; each payment is the payer's own signature.",
];

function minutes(s: number) {
  return s >= 3600 ? `${Math.round(s / 3600)} h hold` : `${Math.round(s / 60)} min hold`;
}

function toUnits(price: string): bigint | null {
  try {
    return /^\d*\.?\d{0,6}$/.test(price) && price !== "" && price !== "." ? parseUnits(price, 6) : null;
  } catch {
    return null;
  }
}

/** "The Long Interval, Fri 7pm" → title "The Long Interval", when "Fri 7pm". A ref with no comma is all title. */
function splitRef(ref: string) {
  const at = ref.lastIndexOf(", ");
  return at > 0 ? { title: ref.slice(0, at), when: ref.slice(at + 2) } : { title: ref, when: null };
}

/** Opening a booking, shared by both layouts: sign as whoever you are, then go to the booking. */
function useOpen() {
  const router = useRouter();
  const { act, me, people } = useIdentity();
  const seed = useSeedNewBooking();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open(venue: Venue, units: bigint, seats: number, ref: string) {
    setBusy(true);
    setError(null);
    const r = await act({ op: "create", venueId: `${venue.id}`, seatPrice: `${units}`, seats, ref: refFromText(ref) });
    setBusy(false);
    // Confirmed on-chain (status 200): show the new booking straight away. A 202 (sent, not yet seen) reads the chain.
    if (r.ok && r.bookingId && r.status === 200 && me) {
      seed({ id: BigInt(r.bookingId), venue, organiser: me.address, seatPrice: units, seats, ref: refToText(refFromText(ref)), known: people.map((p) => p.address) });
    }
    if (r.ok && r.bookingId) router.push(`/b/${r.bookingId}`);
    else if (r.ok) setError(r.message ?? "Sent. Find it under Your bookings in a moment.");
    else setError(r.message ?? "Couldn't open the booking. Nothing was charged.");
  }
  return { busy, error, setError, open };
}

function Stepper({ seats, set }: { seats: number; set: (n: number) => void }) {
  return (
    <div className="stepper">
      <button type="button" aria-label="Fewer seats" disabled={seats <= 2} onClick={() => set(seats - 1)}>
        −
      </button>
      <output aria-live="polite">{seats}</output>
      <button type="button" aria-label="More seats" disabled={seats >= 8} onClick={() => set(seats + 1)}>
        +
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ from a venue's link: a checkout */

function VenueCheckout({ link }: { link: VenueLink }) {
  const { me, people, choose } = useIdentity();
  const venues = useVenues();
  const venue = (venues.data ?? []).find((v) => `${v.id}` === link.venue && v.active);
  const missing = !!venues.data && !venue;
  const [seats, setSeats] = useState(4);
  const [typedRef, setRef] = useState("");
  const [typedPrice, setPrice] = useState("0.10");
  const ref = (link.ref ?? typedRef).trim();
  const price = link.price ?? typedPrice;
  const units = toUnits(price);
  const { busy, error, setError, open } = useOpen();
  const organiser = people.find((p) => ROLE[p.key] === "Organiser");
  const cinema = venue ? isCinema(venue.name) : false;
  const heading = link.ref ? splitRef(link.ref) : null;

  const refBytes = new TextEncoder().encode(ref).length;
  const problem = !venue
    ? "This venue isn't taking group bookings right now."
    : !units || units < 10_000n
      ? "The seat price must be at least 0.01 tUSD8."
      : refBytes === 0
        ? "Say what you're booking, for example a screening and its time."
        : refBytes > 32
          ? "Keep it to 32 characters."
          : null;

  // "Continue as Nanret" picks the demo organiser, then opens the booking once that choice has landed.
  const openOnceChosen = useRef(false);
  function go() {
    if (problem || !venue || !units) return setError(problem);
    if (me) return open(venue, units, seats, ref);
    if (organiser) {
      openOnceChosen.current = true;
      return choose(organiser.key);
    }
    choose("wallet");
  }
  useEffect(() => {
    if (!openOnceChosen.current || !me || !venue || !units || problem) return;
    openOnceChosen.current = false;
    open(venue, units, seats, ref);
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back to where a venue's link lives: the demo cinema's site for Sixth Row Cinema, else the venue's page.
  const back = { href: link.venue === "3" ? "/demo/sixth-row-cinema" : `/venue/${link.venue}`, label: venue?.name ?? "Back" };

  return (
    <main className="app">
      <AppBar back={back} />
      {heading ? (
        <>
          <h1 className="app-title">{heading.title}</h1>
          {/* The back link already names the venue, so the line under the title is only the time. */}
          {heading.when && <p className="app-status">{heading.when}</p>}
        </>
      ) : (
        <>
          <h1 className="app-title">Book as a group</h1>
          <label className="field">
            <span>What are you booking?</span>
            <input name="ref" value={typedRef} onChange={(e) => setRef(e.target.value)} placeholder="A screening and its time, e.g. Fri 7pm" autoComplete="off" maxLength={32} />
          </label>
        </>
      )}

      {missing ? (
        <p className="notice bad">This venue isn&apos;t taking group bookings right now. Go back to its site, or open a booking from the app instead.</p>
      ) : venues.isError ? (
        <p className="notice bad">Couldn&apos;t load the venue. It retries in a moment.</p>
      ) : (
        // Only seats: yours filled, one open for each friend. The price lives in the receipt below.
        <section className="card" aria-label={`${seats} seats: yours, and one for each friend`}>
          {cinema && (
            <div className="theatre" style={{ marginTop: 4 }}>
              <div className="screen" aria-hidden="true" />
              <span className="screen-label" aria-hidden="true">
                Screen
              </span>
            </div>
          )}
          <ul className="seats" aria-hidden="true" style={{ marginTop: cinema ? undefined : 6, marginBottom: 4 }}>
            {Array.from({ length: seats }, (_, i) => (
              <li key={i} className={`seat ${i === 0 ? "paid me" : "open"}`} style={{ listStyle: "none" }}>
                <CinemaSeat />
                <span>{i === 0 ? "You" : "\u00a0"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="count-row">
        <span id="count-label">How many of you?</span>
        <Stepper seats={seats} set={setSeats} />
      </div>
      {!link.price && (
        <label className="field">
          <span>Price per seat (tUSD8)</span>
          <input name="price" value={typedPrice} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" autoComplete="off" />
        </label>
      )}

      {/* The receipt: what you pay now, what your friends pay from the link, and the total the venue gets. */}
      <div className="rows receipt" aria-label="What everyone pays">
        <div className="row">
          <span className="who">You, now</span>
          <span className="state">{units ? fmt(units) : "–"}</span>
        </div>
        <div className="row">
          <span className="who">
            {seats - 1} {seats - 1 === 1 ? "friend" : "friends"}, from your link
          </span>
          <span className="state">
            {seats - 1} × {units ? fmt(units) : "–"}
          </span>
        </div>
        <div className="row receipt-total">
          <span className="who">Total{venue ? ` · held ${minutes(venue.holdWindow).replace(" hold", "")}` : ""}</span>
          <span className="state">{units ? fmt(units * BigInt(seats)) : "–"} tUSD8</span>
        </div>
      </div>

      <button type="button" className="primary" style={{ marginTop: "auto" }} disabled={busy || missing} onClick={go}>
        {busy
          ? me?.kind === "wallet"
            ? "Confirm in your wallet…"
            : "Opening the booking…"
          : me
            ? `Open and pay my seat · ${units ? fmt(units) : "–"}`
            : organiser
              ? `Continue as ${organiser.name} (demo) · ${units ? fmt(units) : "–"}`
              : "Connect your wallet"}
      </button>
      {!me && organiser && (
        <div className="center">
          <button type="button" className="textlink" onClick={() => choose("wallet")}>
            Use my own wallet instead
          </button>
        </div>
      )}
      <div className="result" aria-live="polite">{error && <p className="notice bad">{error}</p>}</div>
      <SwitchSheet />
    </main>
  );
}

/* ------------------------------------------------------------ from the app: a form */

function NewBooking() {
  const { me, setSheetOpen } = useIdentity();
  const venues = useVenues();
  const active = useMemo(() => (venues.data ?? []).filter((v) => v.active).sort((a, b) => Number(b.id - a.id)), [venues.data]);
  const [venueId, setVenueId] = useState<string | null>(null);
  const chosen = venueId ?? (active[0] ? `${active[0].id}` : null);
  const venue = active.find((v) => `${v.id}` === chosen);
  const [seats, setSeats] = useState(4);
  const [price, setPrice] = useState("0.10");
  const [ref, setRef] = useState("Screen 1, Fri 7pm");
  const { busy, error, setError, open } = useOpen();
  const units = toUnits(price);
  const refBytes = new TextEncoder().encode(ref.trim()).length;
  const problem = !venue ? "Choose a venue." : !units || units < 10_000n ? "The seat price must be at least 0.01 tUSD8." : refBytes === 0 ? "Add a name for the booking." : refBytes > 32 ? "Keep the name to 32 characters." : null;

  function go() {
    if (!me) return setSheetOpen(true);
    if (problem || !venue || !units) return setError(problem);
    open(venue, units, seats, ref.trim());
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
          <p className="notice bad">Couldn&apos;t load the venues. It retries in a moment.</p>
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
        <Stepper seats={seats} set={setSeats} />
      </div>

      <label className="field">
        <span>Price per seat (tUSD8)</span>
        <input name="price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" autoComplete="off" />
        {units && <small>{fmt(units * BigInt(seats))} tUSD8 for all {seats} seats</small>}
      </label>

      <button type="button" className="primary" disabled={busy} onClick={go}>
        {busy ? (me?.kind === "wallet" ? "Confirm in your wallet…" : "Opening the booking…") : me ? `Open and pay my seat · ${units ? fmt(units) : "–"}` : "Choose who you are"}
      </button>
      <p className="under" style={{ minHeight: "2lh" }}>{venue ? `${venue.name} holds the seats for ${minutes(venue.holdWindow).replace(" hold", "")}. Unfilled, everyone is refunded.` : "No gas needed."}</p>
      <div className="result" aria-live="polite">{error && <p className="notice bad">{error}</p>}</div>
      <SwitchSheet />
    </main>
  );
}

export default function NewPage({ searchParams }: { searchParams: SearchParams }) {
  const link = parseLink(use(searchParams));
  if (link.venue) {
    const heading = link.ref ? splitRef(link.ref).title : "Book as a group";
    return (
      <PhoneStage
        title={heading}
        lede={link.ref ? "You came from a venue's link. The screening and the seat price come from it; you choose how many of you are going." : "You came from a venue's link. Say what you're booking and how many of you are going; the venue sets the seat price."}
        tips={CHECKOUT_TIPS}
      >
        <VenueCheckout link={link} />
      </PhoneStage>
    );
  }
  return (
    <PhoneStage title="Open a booking" lede="Pick the screening, set the seats, pay your own. Then share the link." tips={TIPS}>
      <NewBooking />
    </PhoneStage>
  );
}
