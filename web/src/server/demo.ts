import { isHex, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

/**
 * Demo people: throwaway test wallets whose keys live only in the server's environment (DEMO_KEY_<NAME>).
 * They exist so anyone can try the app without a wallet. They are NOT the wallets used on Demo Day.
 * The server never signs arbitrary data with them: /api/demo builds each FullHouse payload itself.
 */
export const DEMO_PEOPLE = [
  { key: "nanret", name: "Nanret", env: "DEMO_KEY_NANRET" },
  { key: "musa", name: "Musa", env: "DEMO_KEY_MUSA" },
  { key: "ada", name: "Ada", env: "DEMO_KEY_ADA" },
] as const;

export type DemoKey = (typeof DEMO_PEOPLE)[number]["key"];

const cache = new Map<string, PrivateKeyAccount | null>();

export function demoAccount(key: string): PrivateKeyAccount | undefined {
  const person = DEMO_PEOPLE.find((p) => p.key === key);
  if (!person) return undefined;
  if (!cache.has(key)) {
    const raw = process.env[person.env]?.trim();
    const hex = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    cache.set(key, raw && isHex(hex) && hex.length === 66 ? privateKeyToAccount(hex) : null);
  }
  return cache.get(key) ?? undefined;
}

/** The demo people that have a key configured, as the browser may see them (no keys). */
export function demoPeople() {
  return DEMO_PEOPLE.flatMap((p) => {
    const a = demoAccount(p.key);
    return a ? [{ key: p.key, name: p.name, address: a.address }] : [];
  });
}

/** Per IP, demo actions per minute. On top of the relayer's own per-IP and per-signer limits. */
export const DEMO_PER_IP_PER_MINUTE = (() => {
  const v = Number(process.env.DEMO_PER_IP_PER_MINUTE);
  return Number.isFinite(v) && v > 0 ? v : 8;
})();
