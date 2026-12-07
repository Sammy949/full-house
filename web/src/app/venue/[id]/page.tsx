"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { addressUrl, txUrl } from "@aevum-kit/aevum";
import { AppBar } from "@/components/AppBar";
import { fmt } from "@/components/Booking";
import { SwitchSheet } from "@/components/Identity";
import { PhoneStage } from "@/components/Phone";
import { useNetwork } from "@/lib/network";
import { listedPrice } from "@/lib/listedPrices";
import { usePayoutTx, useVenue, useVenueBookings, type Status, type Venue, type VenueBooking } from "@/lib/reads";

const TIPS = [
  "Any venue can take group bookings: register once, then link to /new with your venue's number.",
  "The venue is paid in the same transaction as the last seat. No invoices, no chasing.",
  "Everything on this page is read straight from the contract on QDay Aevum testnet.",
];

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const holdText = (s: number) => (s >= 3600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 60)} min`);
const STATE: Record<Status, string> = { open: "Open", confirmed: "Paid out", expired: "Expired", cancelled: "Cancelled" };

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(what: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  }
  return { copied, copy };
}

export default function VenuePage() {
  const params = useParams<{ id: string }>();
  const id = /^\d{1,6}$/.test(params.id) ? BigInt(params.id) : undefined;
  const venue = useVenue(id);
  const v = venue.data;
  const name = v?.name ?? "Venue";
  const missing = id === undefined || v === null;
  const failed = !v && !missing && (venue.isError || venue.errorUpdateCount > 0);
  const loading = !v && !missing && !failed;

  return (
    <PhoneStage title={`What ${name} sees`} lede="One link takes group bookings. Every seat is paid up front, and the venue is paid the moment the booking is full." tips={TIPS}>
      <main className="app">
        <AppBar back />
        {loading ? (
          <div aria-hidden="true">
            <h1 className="app-title">
              <span className="skel-text">Sixth Row Cinema</span>
            </h1>
            <p className="app-status">
              <span className="skel-text">Taking group bookings</span>
            </p>
          </div>
        ) : (
          <>
            <h1 className="app-title">{name}</h1>
            {v ? (
              <p className="app-status">
                <span className={`dot ${v.active ? "ok" : "bad"}`} aria-hidden="true" />
                {v.active ? "Taking group bookings" : "Not taking bookings"}
              </p>
            ) : (
              <p className="app-status">&nbsp;</p>
            )}
          </>
        )}

        {missing ? (
          <p className="notice" style={{ marginTop: 18 }}>
            There's no venue with this number. Check the link.
          </p>
        ) : failed ? (
          <p className="notice bad" style={{ marginTop: 18 }}>
            Couldn't read the venue from the chain. It retries in a moment.
          </p>
        ) : (
          <VenueBody v={v ?? undefined} />
        )}
      </main>
      <SwitchSheet />
    </PhoneStage>
  );
}

/** The venue's listed price rides on its link, where the booking form shows it fixed (an app behaviour). */
const linkPriceParam = (id: bigint) => {
  const p = listedPrice(id);
  return p === undefined ? "" : `&price=${fmt(p)}`;
};

function VenueBody({ v }: { v: Venue | undefined }) {
  const { net } = useNetwork();
  const { copied, copy } = useCopy();
  // From the route, not the loaded venue, so the link is there from the first paint (no shift).
  const routeId = useParams<{ id: string }>().id;
  const isDemoCinema = routeId === "3";
  const listed = listedPrice(routeId);
  const bookings = useVenueBookings(v?.id);
  const link = v && typeof window !== "undefined" ? `${location.origin}/new?venue=${v.id}${linkPriceParam(v.id)}` : "";
  const snippet = `<a href="${link}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#140c0e;color:#f3eae6;font:600 16px system-ui,sans-serif;text-decoration:none">Book as a group</a>`;
  // Cancelled bookings are left out (everyone was refunded, nothing happened at the venue); each still opens by its link.
  const list = (bookings.data ?? []).filter((b) => b.status !== "cancelled");
  const paidOut = list.filter((b) => b.status === "confirmed");
  const total = paidOut.reduce((s, b) => s + b.seatPrice * BigInt(b.seats), 0n);

  return (
    <>
      <div className="rows" style={{ marginTop: 18 }}>
        <div className="row">
          <span className="who">Hold window</span>
          <span className="state">{v ? holdText(v.holdWindow) : <span className="skel-text">20 min</span>}</span>
        </div>
        <div className="row">
          <span className="who">Organisers can cover seats</span>
          <span className="state">{v ? (v.allowBackstop ? "Yes" : "No") : <span className="skel-text">Yes</span>}</span>
        </div>
        {listed !== undefined && (
          <div className="row">
            <span className="who">
              Listed seat price
              <small>An app setting, not on-chain. Bookings at another price are flagged below.</small>
            </span>
            <span className="state">{fmt(listed)} tUSD8</span>
          </div>
        )}
        <div className="row">
          <span className="who">Paid to</span>
          <span className="state mono" translate="no">
            {!v ? (
              <span className="skel-text">0x0000…0000</span>
            ) : net.hasExplorer ? (
              <a href={addressUrl(v.payout)} target="_blank" rel="noreferrer" className="inline-link">
                {short(v.payout)}
              </a>
            ) : (
              short(v.payout)
            )}
          </span>
        </div>
      </div>

      <h2 className="section-h">Book as a group</h2>
      <p className="under" style={{ textAlign: "left", marginTop: 0 }}>
        Put this link on your site or tickets. It opens a group booking here with {v ? v.name : "your venue"} already chosen{listed !== undefined ? " and your listed price fixed" : ""}.
      </p>
      <p className="mono link-box" translate="no">
        {link || <span className="skel-text">https://fullhouse/new?venue=3</span>}
      </p>
      <button type="button" className="primary" disabled={!v} onClick={() => copy("link", link)}>
        {copied === "link" ? "Link copied" : "Copy the link"}
      </button>
      <div className="center">
        <button type="button" className="textlink" disabled={!v} onClick={() => copy("html", snippet)}>
          {copied === "html" ? "Button HTML copied" : "Copy it as a button for your site"}
        </button>
      </div>
      {isDemoCinema && (
        <div className="center">
          <Link href="/demo/sixth-row-cinema" className="textlink">
            See the button on a demo cinema site
          </Link>
        </div>
      )}

      <h2 className="section-h">Bookings here</h2>
      {bookings.isLoading || !v ? (
        <div className="rows" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="row">
              <span className="who">
                <b className="skel-text">Screen 1, Fri 7pm</b>
                <small className="skel-text">4 of 4 paid · 0.40 tUSD8</small>
              </span>
            </div>
          ))}
        </div>
      ) : bookings.isError ? (
        <p className="notice bad">Couldn't read the bookings from the chain. It retries in a moment.</p>
      ) : !list.length ? (
        <p className="notice">No bookings yet. Share the link above.</p>
      ) : (
        <div className="rows">
          {list.map((b) => (
            <Link key={`${b.id}`} href={`/b/${b.id}`} className="row row-link">
              <span className="who">
                <b>{b.ref || `Booking ${b.id}`}</b>
                <small>
                  {b.status === "expired" || b.status === "cancelled" ? "Everyone refunded" : `${b.status === "confirmed" ? b.seats : b.paidSeats} of ${b.seats} paid`} · {fmt(b.seatPrice * BigInt(b.seats))} tUSD8
                </small>
                {listed !== undefined && b.seatPrice !== listed && (
                  <small className="price-flag">
                    {fmt(b.seatPrice)} a seat · your listed price is {fmt(listed)}
                  </small>
                )}
              </span>
              <span className="state">
                <span className={`dot ${b.status === "confirmed" || b.status === "open" ? "ok" : "bad"}`} aria-hidden="true" />
                {STATE[b.status]}
              </span>
            </Link>
          ))}
        </div>
      )}

      {paidOut.length > 0 && v && (
        <>
          <h2 className="section-h">Payouts</h2>
          <p className="under" style={{ textAlign: "left", marginTop: 0 }}>
            {fmt(total)} tUSD8 paid to {v.name} across {paidOut.length} {paidOut.length === 1 ? "booking" : "bookings"}, each in the transaction that filled the last seat.
          </p>
          <div className="rows">
            {paidOut.map((b) => (
              <PayoutRow key={`${b.id}`} b={b} v={v} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function PayoutRow({ b, v }: { b: VenueBooking; v: Venue }) {
  const { net } = useNetwork();
  const tx = usePayoutTx(b.id, b.deadline, v.holdWindow, true);
  return (
    <div className="row">
      <span className="who">
        <b>{fmt(b.seatPrice * BigInt(b.seats))} tUSD8</b>
        <small>{b.ref || `Booking ${b.id}`}</small>
      </span>
      <span className="state">
        {!net.hasExplorer ? (
          "Paid"
        ) : tx.isLoading ? (
          <span aria-live="polite">Finding the transaction…</span>
        ) : tx.data ? (
          <a href={txUrl(tx.data)} target="_blank" rel="noreferrer" className="inline-link">
            View the transaction
          </a>
        ) : (
          <a href={addressUrl(v.payout)} target="_blank" rel="noreferrer" className="inline-link">
            See it on the explorer
          </a>
        )}
      </span>
    </div>
  );
}
