/**
 * Before a demo: are the demo people and the relayer ready?
 *
 * Reads the demo people's addresses from the running app (GET /api/demo, addresses only: this script never sees a
 * key), prints each tUSD8 balance, and for anyone below the target prints the `cast send` that tops them up from the
 * venue payout wallet (the deployer, where every demo payment lands). You run those yourself with your keystore.
 * Also asks the relayer whether it is on and has gas.
 *
 *   pnpm example topup-demo                 # target 0.50 tUSD8 each, app on http://localhost:3000
 *   TOPUP_TARGET=0.30 APP_URL=https://… pnpm example topup-demo
 */
import { formatUnits, parseUnits, type Address } from "viem";
import { erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { fullHouseAbi, FULLHOUSE_AEVUM } from "@full-house/fullhouse";
import { connect } from "./env";

const appUrl = (process.env.APP_URL?.trim() || "http://localhost:3000").replace(/\/$/, "");
const target = parseUnits(process.env.TOPUP_TARGET?.trim() || "0.50", 6);
const SHOWCASE_VENUE = 3n;

const { client, chain, rpcUrl } = await connect();
const balance = (a: Address) => client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const tusd = (v: bigint) => formatUnits(v, 6);

const demo = await fetch(`${appUrl}/api/demo`).then((r) => r.json() as Promise<{ people?: { name: string; address: Address }[] }>).catch(() => null);
if (!demo?.people?.length) {
  console.error(`No demo people from ${appUrl}/api/demo. Is the app running, with DEMO_KEY_* set in web/.env.local?`);
  process.exit(1);
}

const venue = await client.readContract({ address: FULLHOUSE_AEVUM.address, abi: fullHouseAbi, functionName: "getVenue", args: [SHOWCASE_VENUE] });
const payout = venue.payout;
const payoutBalance = await balance(payout);

console.log(`Chain ${chain.id}. Target ${tusd(target)} tUSD8 per demo person.\n`);
let needed = 0n;
const sends: string[] = [];
for (const p of demo.people) {
  const b = await balance(p.address);
  const short = b < target ? target - b : 0n;
  console.log(`  ${p.name.padEnd(8)} ${p.address}  ${tusd(b).padStart(6)} tUSD8${short ? `  needs ${tusd(short)}` : "  ok"}`);
  if (short) {
    needed += short;
    sends.push(`cast send ${TUSD8_ADDRESS} "transfer(address,uint256)" ${p.address} ${short} --rpc-url ${rpcUrl} --account "$ACCOUNT"`);
  }
}
console.log(`\n  Venue payout wallet ${payout}  ${tusd(payoutBalance)} tUSD8`);

if (!sends.length) console.log("\nEveryone is at or above the target. Nothing to send.");
else {
  console.log(`\nTop-ups total ${tusd(needed)} tUSD8, sent from the venue payout wallet. Run with your keystore name in ACCOUNT:\n`);
  for (const s of sends) console.log(`  ${s}`);
  if (payoutBalance < needed) console.log(`\n  The payout wallet has ${tusd(payoutBalance)}, short of ${tusd(needed)}. Claim test tUSD8 from the QDay faucet first.`);
}

const relay = await fetch(`${appUrl}/api/relay?chainId=${chain.id}`).then((r) => r.json()).catch((e: Error) => ({ error: e.message }));
console.log(`\nRelayer: ${JSON.stringify(relay)}`);
