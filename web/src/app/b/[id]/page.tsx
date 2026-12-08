"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { isAddress } from "viem";
import { BookingCard, CardSkeleton, fmt } from "@/components/Booking";
import { AppBar } from "@/components/AppBar";
import { type ActResult, Sheet, SwitchSheet, useIdentity } from "@/components/Identity";
import { PhoneStage } from "@/components/Phone";
import type { Op } from "@/lib/ops";
import { rememberTagged, useBooking, useSecondsLeft, type BookingView } from "@/lib/reads";

const TIPS = [
  "Pay a seat as Musa or Ada, then switch to Nanret to see the organiser's view.",
  "Nobody here holds gas. Full House's relayer sends every transaction; each payment is the payer's own signature.",
  "If the hold runs out before the last seat, anyone can refund everyone.",
];

function Result({ r, done }: { r: ActResult | null; done: string }) {
  if (!r) return null;
  if (!r.ok) return <p className="notice bad">{r.message}</p>;
  if (r.status === 202)
    return (
      <p className="notice">
        {r.message}{" "}
        {r.explorer && (
          <a href={r.explorer} target="_blank" rel="noreferrer">
            Check the transaction
          </a>
        )}
      </p>
    );
  return (
    <p className="under" style={{ marginTop: 12 }}>
      <span className="sr-only">{done} </span>
      {r.explorer && (
        <a href={r.explorer} target="_blank" rel="noreferrer" style={{ color: "var(--brass)" }}>
          View the transaction
        </a>
      )}
    </p>
  );
}

export default function BookingPage() {
  const params = useParams<{ id: string }>();
  const id = /^\d{1,20}$/.test(params.id) ? BigInt(params.id) : undefined;
  const { me, people, peopleReady, ready, act, nameOf, isMe, setSheetOpen } = useIdentity();
  const known = people.map((p) => p.address);
  const q = useBooking(id, me?.address, known, ready && peopleReady);
  const b = q.data;
  const secondsLeft = useSecondsLeft(b?.deadline, b?.clockSkew ?? 0) ?? 0;
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ r: ActResult; done: string } | null>(null);
  const [confirm, setConfirm] = useState<null | "cover" | "cancelBooking" | "cancelSeat" | "tag">(null);

  // A result belongs to whoever did it: clear it when you switch people.
  useEffect(() => setResult(null), [me?.address]);

  async function run(op: Op, pending: string, done: string) {
    setBusy(pending);
    setResult(null);
    const r = await act(op);
    setBusy(null);
    setResult({ r, done });
    await q.refetch();
    // The public RPC is load-balanced: a node can lag the one that saw the receipt. Read again shortly.
    setTimeout(() => q.refetch(), 2500);
  }

  const isOrganiser = !!b && isMe(b.organiser);
  // "No such booking" only when the chain answered (null). A failed read that is retrying resets to pending in
  // TanStack Query, so "fetched, no data, no error" can still mean the RPC is down: errorUpdateCount remembers it.
  const missing = id === undefined || q.data === null;
  const failed = !b && !missing && (q.isError || q.errorUpdateCount > 0);
  const loading = !b && !missing && !failed;
  const title = b ? b.ref || `Booking ${b.id}` : "Booking";

  return (
    <PhoneStage title={title} lede="A group booking at the cinema. Everyone pays their own seat; the cinema is paid the moment the last one is in." tips={TIPS}>
      <main className="app">
        <AppBar back />
        {loading ? (
          <div aria-hidden="true">
            <h1 className="app-title">
              <span className="skel-text">Screen 1, Fri 7pm</span>
            </h1>
            <p className="app-status">
              <span className="skel-text">Open, 2 seats left</span>
            </p>
          </div>
        ) : (
          <>
            <h1 className="app-title">{title}</h1>
            {b ? <StatusLine b={b} secondsLeft={secondsLeft} isOrganiser={isOrganiser} /> : <p className="app-status">&nbsp;</p>}
          </>
        )}

        {missing ? (
          <p className="notice">There's no booking with this number. Check the link you were sent.</p>
        ) : failed ? (
          <p className="notice bad">Couldn't read the booking from the chain. It retries every few seconds.</p>
        ) : !b ? (
          <CardSkeleton />
        ) : (
          <>
            <BookingCard b={b} secondsLeft={secondsLeft} nameOf={nameOf} isMe={isMe} />
            {!me ? (
              <>
                <button type="button" className="primary" onClick={() => setSheetOpen(true)}>
                  Choose who you are
                </button>
                <p className="under">Try it as a demo person, or connect your own wallet.</p>
              </>
            ) : isOrganiser ? (
              <OrganiserView b={b} secondsLeft={secondsLeft} busy={busy} run={run} openConfirm={setConfirm} nameOf={nameOf} />
            ) : (
              <FriendView b={b} secondsLeft={secondsLeft} busy={busy} run={run} openConfirm={setConfirm} nameOf={nameOf} />
            )}
            <div className="result" aria-live="polite">
              {result && <Result r={result.r} done={result.done} />}
            </div>
          </>
        )}
      </main>
      <SwitchSheet />
      {b && confirm && <ConfirmSheet kind={confirm} b={b} close={() => setConfirm(null)} run={run} busy={busy} />}
    </PhoneStage>
  );
}

function StatusLine({ b, secondsLeft, isOrganiser }: { b: BookingView; secondsLeft: number; isOrganiser: boolean }) {
  const leftSeats = b.seats - b.paidSeats;
  const text =
    b.status === "open"
      ? secondsLeft > 0
        ? `Open, ${leftSeats} ${leftSeats === 1 ? "seat" : "seats"} left`
        : "Hold ran out, waiting for refunds"
      : b.status === "confirmed"
        ? "Confirmed"
        : b.status === "expired"
          ? "Expired, refunded"
          : "Cancelled, refunded";
  const tone = b.status === "confirmed" ? "ok" : b.status === "open" && secondsLeft > 0 ? "ok" : "bad";
  return (
    <p className="app-status">
      <span className={`dot ${tone}`} aria-hidden="true" />
      {text}
      {isOrganiser ? " · you're organising" : ""}
    </p>
  );
}

type Run = (op: Op, pending: string, done: string) => Promise<void>;
interface ViewProps {
  b: BookingView;
  secondsLeft: number;
  busy: string | null;
  run: Run;
  openConfirm: (k: "cover" | "cancelBooking" | "cancelSeat" | "tag") => void;
  nameOf: (a?: Address) => string;
}

function RefundEveryone({ b, busy, run }: Pick<ViewProps, "b" | "busy" | "run">) {
  return (
    <>
      <button type="button" className="primary" disabled={!!busy} onClick={() => run({ op: "expire", bookingId: `${b.id}` }, "Refunding everyone…", "Everyone was refunded.")}>
        {busy ?? "Refund everyone"}
      </button>
      <p className="under">The hold ran out before the last seat. Anyone can send the refunds; nobody pays gas.</p>
    </>
  );
}

function FriendView({ b, secondsLeft, busy, run, openConfirm, nameOf }: ViewProps) {
  const id = `${b.id}`;
  const held = b.me?.held ?? 0;
  const { me } = useIdentity();
  const debt = b.ious.find((x) => me && x.address.toLowerCase() === me.address.toLowerCase());
  const org = nameOf(b.organiser);

  if (b.status === "open") {
    if (secondsLeft <= 0) return <RefundEveryone b={b} busy={busy} run={run} />;
    if (held > 0)
      return (
        <>
          <p className="notice">Your seat is paid. You'll be refunded if the booking doesn't fill.</p>
          <div className="center">
            <button type="button" className="textlink" disabled={!!busy} onClick={() => openConfirm("cancelSeat")}>
              {busy ?? "Can't make it? Cancel my seat"}
            </button>
          </div>
        </>
      );
    const short = (b.me?.balance ?? 0n) < b.seatPrice;
    return (
      <>
        <button type="button" className="primary" disabled={!!busy || short} onClick={() => run({ op: "pay", bookingId: id }, me?.kind === "wallet" ? "Confirm in your wallet…" : "Paying your seat…", "Seat paid.")}>
          {busy ?? `Pay my seat · ${fmt(b.seatPrice)} tUSD8`}
        </button>
        {short ? (
          <p className="under">
            You need {fmt(b.seatPrice)} tUSD8 and have {fmt(b.me?.balance ?? 0n)}. Get test tUSD8 from the QDay faucet.
          </p>
        ) : (
          <p className="under">No gas needed. You sign, Full House sends it. {org} is organising.</p>
        )}
      </>
    );
  }
  if (b.status === "confirmed") {
    if (debt && debt.owed > 0n)
      return (
        <>
          <p className="notice">
            {org} covered a seat for you. You owe {org} {fmt(debt.owed)} tUSD8.
          </p>
          <button type="button" className="primary" disabled={!!busy} onClick={() => run({ op: "settle", bookingId: id }, me?.kind === "wallet" ? "Confirm in your wallet…" : "Paying it back…", `Settled. ${org} has been paid back.`)}>
            {busy ?? `Settle ${fmt(debt.owed)} with ${org}`}
          </button>
          <p className="under">It goes straight to {org}. No gas needed.</p>
        </>
      );
    if (debt) return <p className="notice">You settled {fmt(debt.assigned)} tUSD8 with {org}. See you at the cinema.</p>;
    if (held > 0) return <p className="notice">Your seat is paid. See you at the cinema.</p>;
    return <p className="notice">This booking is full. Ask {org} to open another one.</p>;
  }
  const wasPayer = b.payers.some((p) => me && p.address.toLowerCase() === me.address.toLowerCase());
  return <p className="notice">{wasPayer ? `Refunded ${fmt(b.seatPrice)} tUSD8 to your wallet.` : "This booking is closed. Everyone who paid was refunded."}</p>;
}

function OrganiserView({ b, secondsLeft, busy, run, openConfirm, nameOf }: ViewProps) {
  const [copied, setCopied] = useState(false);
  const leftSeats = b.seats - b.paidSeats;
  async function share() {
    const url = `${location.origin}/b/${b.id}`;
    const text = `${b.ref || "Cinema night"} at ${b.venue.name}: pay your seat here`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Full House", text, url });
        return;
      } catch {
        // cancelled or unsupported: fall back to copying
      }
    }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (b.status === "open") {
    return (
      <>
        {secondsLeft <= 0 ? (
          <RefundEveryone b={b} busy={busy} run={run} />
        ) : (
          <>
            <button type="button" className="primary" disabled={!!busy} onClick={share}>
              {busy ?? (copied ? "Link copied" : "Share the link")}
            </button>
            <p className="under">Everyone pays their own seat from the link. No gas needed.</p>
          </>
        )}
        <WhoIsIn b={b} nameOf={nameOf} />
        {secondsLeft > 0 && (
          <div className="rows" style={{ marginTop: 12 }}>
            {b.allowBackstop && leftSeats > 0 && (
              <button type="button" className="row row-btn" disabled={!!busy} onClick={() => openConfirm("cover")}>
                <span className="who">
                  <b>
                    Cover the last {leftSeats} {leftSeats === 1 ? "seat" : "seats"} · {fmt(b.seatPrice * BigInt(leftSeats))}
                  </b>
                  <small>Confirm now and tag friends to pay you back</small>
                </span>
                <Chevron />
              </button>
            )}
            <button type="button" className="row row-btn" disabled={!!busy} onClick={() => openConfirm("cancelBooking")}>
              <span className="who">
                <b style={{ color: "var(--brick)" }}>Cancel the booking</b>
                <small>Everyone is refunded</small>
              </span>
              <Chevron />
            </button>
          </div>
        )}
      </>
    );
  }
  if (b.status === "confirmed") {
    const untagged = b.backstopSeats - b.iouSeats;
    return (
      <>
        <WhoIsIn b={b} nameOf={nameOf} />
        {b.backstopSeats > 0 && (
          <>
            <h2 className="section-h">Seats you covered</h2>
            <div className="rows">
              {b.ious.map((x) => (
                <div key={x.address} className="row">
                  <span className="who">
                    <b>{nameOf(x.address)}</b>
                    <small>{x.owed > 0n ? `Owes you ${fmt(x.owed)} tUSD8` : `Paid you back ${fmt(x.assigned)} tUSD8`}</small>
                  </span>
                  <span className="state">
                    <span className={`dot ${x.owed > 0n ? "" : "ok"}`} aria-hidden="true" />
                    {x.owed > 0n ? "Waiting" : "Settled"}
                  </span>
                </div>
              ))}
              {untagged > 0 && (
                <button type="button" className="row row-btn" disabled={!!busy} onClick={() => openConfirm("tag")}>
                  <span className="who">
                    <b>{busy ?? "Tag a friend"}</b>
                    <small>
                      {untagged} covered {untagged === 1 ? "seat" : "seats"} not tagged yet
                    </small>
                  </span>
                  <Chevron />
                </button>
              )}
            </div>
          </>
        )}
      </>
    );
  }
  return <p className="notice">{b.status === "expired" ? "The hold ran out. Everyone, you included, was refunded." : "You cancelled. Everyone was refunded."}</p>;
}

function Chevron() {
  return (
    <svg className="go" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3l5 5-5 5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WhoIsIn({ b, nameOf }: { b: BookingView; nameOf: (a?: Address) => string }) {
  const { isMe } = useIdentity();
  const open = Math.max(0, b.seats - b.paidSeats);
  return (
    <>
      <h2 className="section-h">Who's in</h2>
      <div className="rows">
        {b.payers.map((p) => {
          const isOrg = p.address.toLowerCase() === b.organiser.toLowerCase();
          const covered = isOrg ? b.backstopSeats : 0;
          return (
            <div key={p.address} className="row">
              <span className="who">
                <b>
                  {nameOf(p.address)}
                  {isMe(p.address) ? " (you)" : ""}
                </b>
                {covered > 0 && <small>Also covering {covered} {covered === 1 ? "seat" : "seats"}</small>}
              </span>
              <span className="state">
                <span className="dot ok" aria-hidden="true" />
                Paid
              </span>
            </div>
          );
        })}
        {b.status === "open" &&
          Array.from({ length: open }, (_, i) => (
            <div key={`open-${i}`} className="row">
              <span className="who">
                <b style={{ color: "var(--ink-soft)", fontWeight: 400 }}>Seat {b.paidSeats + i + 1}</b>
              </span>
              <span className="state">
                <span className="dot" aria-hidden="true" />
                Waiting
              </span>
            </div>
          ))}
      </div>
    </>
  );
}

function ConfirmSheet({ kind, b, close, run, busy }: { kind: "cover" | "cancelBooking" | "cancelSeat" | "tag"; b: BookingView; close: () => void; run: Run; busy: string | null }) {
  const { me, people, nameOf } = useIdentity();
  const id = `${b.id}`;
  const wallet = me?.kind === "wallet";
  const leftSeats = b.seats - b.paidSeats;
  const [debtor, setDebtor] = useState<string>("");
  const [custom, setCustom] = useState("");
  const [seats, setSeats] = useState(1);
  const untagged = b.backstopSeats - b.iouSeats;

  if (kind === "tag") {
    const others = people.filter((p) => p.address.toLowerCase() !== b.organiser.toLowerCase());
    const target = debtor === "other" ? custom.trim() : debtor;
    const valid = isAddress(target) && target.toLowerCase() !== b.organiser.toLowerCase();
    return (
      <Sheet title="Tag a friend" note="They'll see what they owe you and can pay it back in one tap." onClose={close}>
        <div className="sheet-list" role="radiogroup" aria-label="Who owes you">
          {others.map((p) => (
            <button key={p.key} type="button" role="radio" aria-checked={debtor === p.address} className="sheet-opt" onClick={() => setDebtor(p.address)}>
              <span>
                {p.name}
                <small>Demo person</small>
              </span>
            </button>
          ))}
          <button type="button" role="radio" aria-checked={debtor === "other"} className="sheet-opt" onClick={() => setDebtor("other")}>
            <span>
              Someone else
              <small>Paste their wallet address</small>
            </span>
          </button>
        </div>
        {debtor === "other" && (
          <label className="field">
            <span>Wallet address</span>
            <input name="debtor" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} translate="no" className="mono" />
          </label>
        )}
        {untagged > 1 && (
          <div className="field">
            <span>Seats they owe for</span>
            <div className="stepper">
              <button type="button" aria-label="Fewer seats" disabled={seats <= 1} onClick={() => setSeats(seats - 1)}>
                −
              </button>
              <output aria-live="polite">{seats}</output>
              <button type="button" aria-label="More seats" disabled={seats >= untagged} onClick={() => setSeats(seats + 1)}>
                +
              </button>
            </div>
          </div>
        )}
        <button
          type="button"
          className="primary"
          disabled={!valid || !!busy}
          onClick={async () => {
            rememberTagged(target as Address);
            close();
            await run({ op: "tag", bookingId: id, debtor: target as Address, seats }, wallet ? "Confirm in your wallet…" : "Tagging…", `${nameOf(target as Address)} owes you ${fmt(b.seatPrice * BigInt(seats))} tUSD8.`);
          }}
        >
          {valid ? `Tag ${nameOf(target as Address)} for ${fmt(b.seatPrice * BigInt(seats))}` : "Choose who owes you"}
        </button>
      </Sheet>
    );
  }

  const copy = {
    cover: {
      title: `Cover ${leftSeats} ${leftSeats === 1 ? "seat" : "seats"}?`,
      note: `You pay ${fmt(b.seatPrice * BigInt(leftSeats))} tUSD8 now and the booking confirms. Then tag friends to pay you back.`,
      action: `Cover ${leftSeats} · ${fmt(b.seatPrice * BigInt(leftSeats))} tUSD8`,
      op: { op: "cover", bookingId: id } as Op,
      pending: "Covering the seats…",
      done: `Covered. ${b.venue.name} has been paid.`,
    },
    cancelBooking: {
      title: "Cancel the booking?",
      note: "Everyone who paid, you included, is refunded in the same transaction. This can't be undone.",
      action: "Cancel and refund everyone",
      op: { op: "cancelBooking", bookingId: id } as Op,
      pending: "Cancelling…",
      done: "Cancelled. Everyone was refunded.",
    },
    cancelSeat: {
      title: "Cancel your seat?",
      note: `You get ${fmt(b.seatPrice)} tUSD8 back now, and your seat opens for someone else.`,
      action: `Cancel my seat · refund ${fmt(b.seatPrice)}`,
      op: { op: "cancelSeat", bookingId: id } as Op,
      pending: "Cancelling your seat…",
      done: "Seat cancelled. You were refunded.",
    },
  }[kind];

  return (
    <Sheet title={copy.title} note={copy.note} onClose={close}>
      <button
        type="button"
        className="primary"
        style={kind === "cover" ? undefined : { background: "var(--brick)", color: "var(--base)" }}
        disabled={!!busy}
        onClick={async () => {
          close();
          await run(copy.op, wallet ? "Confirm in your wallet…" : copy.pending, copy.done);
        }}
      >
        {copy.action}
      </button>
      <div className="center" style={{ marginTop: 4 }}>
        <button type="button" className="textlink" onClick={close}>
          Keep it as it is
        </button>
      </div>
    </Sheet>
  );
}
