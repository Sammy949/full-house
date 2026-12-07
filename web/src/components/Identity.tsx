"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Address } from "viem";
import { useAccount, useDisconnect, usePublicClient, useSignTypedData, useSwitchChain } from "wagmi";
import { buildRelayBody, type Op } from "@/lib/ops";
import { useNetwork } from "@/lib/network";
import { explain } from "@/lib/errors";

export interface DemoPerson {
  key: string;
  name: string;
  address: Address;
}

export type Me = { kind: "demo"; key: string; name: string; address: Address } | { kind: "wallet"; address: Address } | null;

export interface ActResult {
  ok: boolean;
  /** 200 success, 202 sent but unconfirmed, anything else failed. */
  status: number;
  hash?: string;
  explorer?: string;
  bookingId?: string;
  confirmed?: boolean;
  message?: string;
}

interface IdentityState {
  people: DemoPerson[];
  /** False until /api/demo has answered, so the View-as list can hold its space. */
  peopleReady: boolean;
  me: Me;
  /** False until who you were last time is known: the saved choice read, demo people loaded, a wallet reconnected. */
  ready: boolean;
  choose: (key: string | "wallet") => void;
  act: (op: Op) => Promise<ActResult>;
  nameOf: (a: Address | undefined) => string;
  isMe: (a: Address | undefined) => boolean;
  sheetOpen: boolean;
  setSheetOpen: (v: boolean) => void;
}

const Ctx = createContext<IdentityState | null>(null);
/** Who you are lasts for this visit (this tab: reloads and links inside the app), not forever: a new tab or a pasted link
 *  starts with no one chosen. Older versions kept it in localStorage; that copy is removed on load. */
const STORE = "fh.as";
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function IdentityProvider({ children }: { children: ReactNode }) {
  const { net } = useNetwork();
  const { address, isConnected, chainId, status } = useAccount();
  const client = usePublicClient({ chainId: net.chain.id });
  const { signTypedDataAsync } = useSignTypedData();
  const { switchChainAsync } = useSwitchChain();
  const { openConnectModal } = useConnectModal();
  const [people, setPeople] = useState<DemoPerson[]>([]);
  const [peopleReady, setPeopleReady] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [choiceRead, setChoiceRead] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    localStorage.removeItem(STORE);
    setChoice(sessionStorage.getItem(STORE));
    setChoiceRead(true);
    fetch("/api/demo")
      .then((r) => r.json())
      .then((j) => setPeople(j.people ?? []))
      .catch(() => setPeople([]))
      .finally(() => setPeopleReady(true));
  }, []);

  const me: Me = useMemo(() => {
    if (choice === "wallet") return isConnected && address ? { kind: "wallet", address } : null;
    const p = people.find((x) => x.key === choice);
    return p ? { kind: "demo", ...p } : null;
  }, [choice, people, isConnected, address]);

  // With no choice, wait for the demo people too: the welcome screen lists them, so it appears once, complete.
  const ready = choiceRead && (choice === "wallet" ? status !== "reconnecting" && status !== "connecting" : peopleReady);

  const choose = useCallback(
    (key: string) => {
      sessionStorage.setItem(STORE, key);
      setChoice(key);
      if (key === "wallet" && !isConnected) openConnectModal?.();
    },
    [isConnected, openConnectModal],
  );

  const nameOf = useCallback(
    (a: Address | undefined) => {
      if (!a) return "";
      const p = people.find((x) => x.address.toLowerCase() === a.toLowerCase());
      if (p) return p.name;
      return short(a);
    },
    [people],
  );
  const isMe = useCallback((a: Address | undefined) => !!a && !!me && me.address.toLowerCase() === a.toLowerCase(), [me]);

  const act = useCallback(
    async (op: Op): Promise<ActResult> => {
      let res: Response;
      try {
        if (!me) return { ok: false, status: 0, message: "Choose who you are first." };
        if (me.kind === "demo") {
          res = await fetch("/api/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId: net.chain.id, person: me.key, op }) });
        } else {
          if (!client || !net.fullHouse) return { ok: false, status: 0, message: "The app can't reach the network. Try again." };
          if (chainId !== net.chain.id) await switchChainAsync({ chainId: net.chain.id });
          const body = await buildRelayBody(client, net.fullHouse, me.address, (td) => signTypedDataAsync(td as never), op);
          res = await fetch("/api/relay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId: net.chain.id, ...body }) });
        }
      } catch (e) {
        return { ok: false, status: 0, message: explain(e) };
      }
      const j = (await res.json().catch(() => ({}))) as Record<string, string | boolean | undefined>;
      const base = { status: res.status, hash: j.hash as string, explorer: j.explorer as string, bookingId: j.bookingId as string, confirmed: !!j.confirmed };
      if (res.status === 200 && j.status === "success") return { ok: true, ...base };
      if (res.status === 202) return { ok: true, ...base, message: (j.message as string) ?? "Sent. It may take a moment to show." };
      return { ok: false, ...base, message: (j.error as string) ?? "Something went wrong. Nothing was charged." };
    },
    [me, net, client, chainId, switchChainAsync, signTypedDataAsync],
  );

  const value = useMemo(() => ({ people, peopleReady, me, ready, choose, act, nameOf, isMe, sheetOpen, setSheetOpen }), [people, peopleReady, me, ready, choose, act, nameOf, isMe, sheetOpen]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useIdentity() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useIdentity must be used inside <IdentityProvider>");
  return v;
}

export const ROLE: Record<string, string> = { nanret: "Organiser", musa: "Friend", ada: "Friend" };

/** Desktop caption: who the phone is acting as. Same choices as the in-app Switch sheet. */
export function ViewAs() {
  const { people, peopleReady, me, choose } = useIdentity();
  const { address, isConnected } = useAccount();
  return (
    <div className="viewas">
      <h2>View as</h2>
      <div className="viewas-list" role="radiogroup" aria-label="View as">
        {/* Three rows held while the demo people load: the number this demo runs with. */}
        {!peopleReady && [0, 1, 2].map((i) => <span key={i} className="viewas-item skel" aria-hidden="true" />)}
        {people.map((p) => (
          <button key={p.key} type="button" role="radio" aria-checked={me?.kind === "demo" && me.key === p.key} className="viewas-item" onClick={() => choose(p.key)}>
            {p.name}
            <small>{ROLE[p.key] ?? "Demo"} · demo</small>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={me?.kind === "wallet"} className="viewas-item" onClick={() => choose("wallet")}>
          My wallet
          <small>{isConnected && address ? short(address) : "Connect"}</small>
        </button>
      </div>
      <p className="lede" style={{ marginTop: 12, fontSize: 12 }}>
        Demo people are test wallets whose keys this app holds. With your wallet, you sign every payment yourself.
      </p>
    </div>
  );
}

export function SwitchButton() {
  const { me, setSheetOpen, sheetOpen } = useIdentity();
  return (
    <button type="button" className="switch" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
      {me ? (me.kind === "demo" ? me.name : "My wallet") : "Who are you?"}
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M5 6l3-3 3 3M5 10l3 3 3-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export function Sheet({ title, note, onClose, children }: { title: string; note?: string; onClose: () => void; children: ReactNode }) {
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    // Give focus back to whatever opened the sheet when it closes.
    const opener = document.activeElement as HTMLElement | null;
    return () => opener?.focus?.();
  }, []);
  useEffect(() => {
    const glass = document.querySelector(".phone-glass");
    setHost(glass && getComputedStyle(glass).display !== "contents" ? glass : document.body);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (!host) return;
    const box = host.querySelector<HTMLElement>(".sheet");
    (box?.querySelector<HTMLElement>('[aria-checked="true"]') ?? box?.querySelector<HTMLElement>("button, input"))?.focus();
  }, [host]);
  if (!host) return null;
  return createPortal(
    <div className="sheet-layer">
      <button type="button" tabIndex={-1} aria-label="Close" className="sheet-scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <span className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div>
            <h2 id="sheet-title">{title}</h2>
            {note && <p>{note}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>,
    host,
  );
}

/** The in-app Switch sheet. */
export function SwitchSheet() {
  const { people, me, choose, sheetOpen, setSheetOpen } = useIdentity();
  const { address, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  if (!sheetOpen) return null;
  const close = () => setSheetOpen(false);
  return (
    <Sheet title="Who are you?" note="Demo people are test wallets this app holds keys for." onClose={close}>
      <div className="sheet-list" role="radiogroup" aria-label="Who are you">
        {people.map((p) => (
          <button key={p.key} type="button" role="radio" aria-checked={me?.kind === "demo" && me.key === p.key} className="sheet-opt" onClick={() => (choose(p.key), close())}>
            <span>
              {p.name}
              <small>{ROLE[p.key] ?? "Demo"} · demo</small>
            </span>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={me?.kind === "wallet"} className="sheet-opt" onClick={() => (choose("wallet"), close())}>
          <span>
            My wallet
            <small>{isConnected && address ? `${short(address)} · you sign every payment` : "Connect a wallet. No gas token needed."}</small>
          </span>
        </button>
      </div>
      {isConnected && (
        <button type="button" className="textlink" style={{ marginTop: 8 }} onClick={() => disconnect()}>
          Disconnect wallet
        </button>
      )}
    </Sheet>
  );
}
