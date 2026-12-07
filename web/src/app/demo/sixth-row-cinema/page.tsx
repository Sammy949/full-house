"use client";

import Link from "next/link";
import { fmt } from "@/components/Booking";
import { listedPrice } from "@/lib/listedPrices";
import { useVenue } from "@/lib/reads";

/**
 * A made-up cinema's own website, to show where Full House lives for a venue: its "Book as a group" button.
 * The buttons are the exact markup a venue copies from its Full House page (/venue/3), plus the screening and price.
 * Labelled as a demo throughout; the cinema, films and times are invented.
 */
const VENUE_ID = 3n; // Sixth Row Cinema on Aevum testnet (contracts/script/DeployFullHouse.s.sol)
const PRICE = fmt(listedPrice(VENUE_ID) ?? 100_000n); // its listed price (an app setting), passed to the form as ?price=

const SHOWS = [
  { film: "The Long Interval", about: "Drama · 1 h 52 min", times: ["Fri 7pm", "Sat 8:30pm"] },
  { film: "Paper Kites", about: "Comedy · 1 h 38 min", times: ["Fri 9:15pm", "Sun 4pm"] },
  { film: "Night Shift Choir", about: "Musical · 2 h 04 min", times: ["Sat 6pm"] },
];

/** Same look as the snippet on the venue page ("Copy it as a button for your site"). */
const BUTTON = {
  display: "inline-block",
  padding: "12px 20px",
  borderRadius: 12,
  background: "#140c0e",
  color: "#f3eae6",
  font: "600 16px system-ui,sans-serif",
  textDecoration: "none",
} as const;

const groupLink = (film: string, time: string) =>
  `/new?${new URLSearchParams({ venue: `${VENUE_ID}`, ref: `${film}, ${time}`.slice(0, 32), price: PRICE })}`;

export default function DemoCinema() {
  const venue = useVenue(VENUE_ID);
  const hold = venue.data ? Math.round(venue.data.holdWindow / 60) : null;

  return (
    <div className="dv">
      <aside className="dv-note" aria-label="About this page">
        <p>
          <b>Demo venue.</b> Sixth Row Cinema, its films and its times are made up for this testnet demo. Its &ldquo;Book as a
          group&rdquo; buttons are the ones any venue copies from its Full House page.
        </p>
        <Link href={`/venue/${VENUE_ID}`}>See the venue&apos;s side</Link>
      </aside>

      <header className="dv-head">
        <p className="dv-mark" translate="no">
          Sixth Row <span>Cinema</span>
        </p>
        <p className="dv-tag">Three screens. Nobody sits in the front row.</p>
      </header>

      <main className="dv-main">
        <h1>This week</h1>
        <ul className="dv-shows">
          {SHOWS.map((s) => (
            <li key={s.film} className="dv-show">
              <div className="dv-film">
                <h2>{s.film}</h2>
                <p>{s.about}</p>
              </div>
              <ul className="dv-times">
                {s.times.map((t) => (
                  <li key={t}>
                    <span className="dv-time">{t}</span>
                    <a href={groupLink(s.film, t)} style={BUTTON}>
                      Book as a group
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>

        <section className="dv-how" aria-labelledby="dv-how-h">
          <h2 id="dv-how-h">Coming as a group?</h2>
          <p>
            One of you opens the booking and shares the link. Everyone pays their own seat ({PRICE} tUSD8, a test token), and
            nobody needs gas. We hold your seats for {hold ? `${hold} minutes` : "a short while"}. If every seat is paid by
            then, we&apos;re paid in that moment and your seats are confirmed. If not, everyone gets their money back.
          </p>
        </section>
      </main>

      <footer className="dv-foot">Group bookings by Full House, on QDay Aevum testnet.</footer>
    </div>
  );
}
