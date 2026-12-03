/**
 * Drives the relayer (POST /api/relay) over HTTP with real signatures and checks every answer.
 *
 *   anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8556
 *   pnpm example fault-proxy                   # 127.0.0.1:8555 -> anvil, where the app expects the fork
 *   cd web && TRUSTED_IP_HEADER=x-test-ip RELAYER_PER_IP_PER_MINUTE=40 RELAYER_PER_SIGNER_PER_DAY=4 pnpm dev
 *   pnpm example relay-smoke
 *
 * The test settings: the script names each request's "client IP" in x-test-ip (trusted here only), and the
 * per-signer daily cap is lowered so the test can reach it.
 *
 * On the fork it runs the full suite: happy paths, every refusal, and checks that refused requests cost the
 * relayer nothing. It mints tUSD8 to fresh throwaway wallets there (the fork lets anyone impersonate the minter).
 * On Aevum testnet it refuses to run: use `book-live` for the real thing.
 */
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  http,
  parseEther,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { AEVUM_FORK_CHAIN_ID, aevumFork, erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import {
  ActionKind,
  BookingStatus,
  FULLHOUSE_AEVUM,
  fullHouseAbi,
  prepareAction,
  prepareCreate,
  prepareSeat,
  refFromText,
} from "@full-house/fullhouse";

const RELAY = process.env.RELAY_URL ?? "http://localhost:3000/api/relay";
// Talk to anvil directly; the app goes through the fault proxy on 8555.
const rpcUrl = process.env.ANVIL_URL ?? "http://127.0.0.1:8556";
const PROXY = process.env.PROXY_URL ?? "http://127.0.0.1:8555";
const setFault = (mode: string) => fetch(`${PROXY}/__mode`, { method: "POST", body: JSON.stringify({ mode }) });
const fh = FULLHOUSE_AEVUM.address;
const MINTER = "0x4d4b7031D35B74215bebe33F6AF6e682Ea99d0b1" as Address; // tUSD8 master minter (fork only)

// The fork fetches state from Aevum on first touch, which can take a while.
const transport = http(rpcUrl, { timeout: 120_000 });
const client = createPublicClient({ chain: aevumFork, transport });
if ((await client.getChainId()) !== AEVUM_FORK_CHAIN_ID) {
  console.error("relay-smoke only runs on `make fork` (chain 440050). It mints tokens and moves the clock.");
  process.exit(1);
}
const test = createTestClient({ mode: "anvil", chain: aevumFork, transport });
const minter = createWalletClient({ chain: aevumFork, transport });

let failures = 0;
function check(name: string, ok: boolean, detail?: any) {
  // On a pass, show the message a person would read for a refusal.
  const said = ok && detail?.json?.error ? `\n        "${detail.json.error}"` : "";
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? said : `  ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}

/** Each request comes from its own "IP" unless one is given, so the per-IP limit only bites where it's tested. */
async function post(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await fetch(RELAY, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-ip": `smoke-${Math.random()}`, ...headers },
    body: JSON.stringify({ chainId: AEVUM_FORK_CHAIN_ID, ...body }),
  });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}
const str = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

let minterReady = false;
/** A fresh wallet with tUSD8 and no gas token. */
async function wallet(tusd8 = "1"): Promise<PrivateKeyAccount> {
  const acct = privateKeyToAccount(generatePrivateKey());
  const mint = parseUnits(tusd8, 6);
  if (!minterReady) {
    await test.impersonateAccount({ address: MINTER });
    await test.setBalance({ address: MINTER, value: parseEther("10") });
    minterReady = true;
    await minter.writeContract({ account: MINTER, address: TUSD8_ADDRESS, abi: [{ type: "function", name: "configureMinter", stateMutability: "nonpayable", inputs: [{ name: "m", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] }], functionName: "configureMinter", args: [MINTER, 10n ** 15n] });
  }
  await minter.writeContract({ account: MINTER, address: TUSD8_ADDRESS, abi: [{ type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] }], functionName: "mint", args: [acct.address, mint] });
  return acct;
}

const balance = (a: Address) => client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const booking = (id: bigint) => client.readContract({ address: fh, abi: fullHouseAbi, functionName: "getBooking", args: [id] });

async function signedAuth(acct: PrivateKeyAccount, p: { validAfter: bigint; validBefore: bigint; typedData: any }) {
  const signature = await acct.signTypedData(p.typedData);
  return { from: acct.address, validAfter: p.validAfter.toString(), validBefore: p.validBefore.toString(), value: p.typedData.message.value.toString(), signature };
}

async function createBody(organiser: PrivateKeyAccount, venueId: bigint, seats: number, price = "0.1", seconds?: number) {
  const ref = refFromText("Table 4, Sat 8pm");
  const seatPrice = parseUnits(price, 6);
  const p = await prepareCreate({ client, fullHouse: fh, organiser: organiser.address, venueId, seatPrice, seats, ref, seconds });
  return { call: "createBooking", venueId: venueId.toString(), seatPrice: seatPrice.toString(), seats, ref, salt: p.salt, auth: await signedAuth(organiser, p) };
}

async function seatBody(payer: PrivateKeyAccount, bookingId: bigint) {
  const p = await prepareSeat({ client, fullHouse: fh, bookingId, payer: payer.address });
  return { call: "paySeat", bookingId: bookingId.toString(), auth: await signedAuth(payer, p) };
}

async function actionBody(signer: PrivateKeyAccount, kind: ActionKind, bookingId: bigint) {
  const { action, typedData } = await prepareAction({ client, fullHouse: fh, kind, bookingId, signer: signer.address });
  return { call: "executeAction", action: str(action), signature: await signer.signTypedData(typedData) };
}

// ------------------------------------------------------------------ run

const status = await (await fetch(`${RELAY}?chainId=${AEVUM_FORK_CHAIN_ID}`)).json();
check("GET: relayer enabled on the fork", status.enabled === true && status.fullHouse === fh, status);
const relayer = status.relayer as Address;
const sent = () => client.getTransactionCount({ address: relayer });
const startNonce = await sent();

const organiser = await wallet();
const friend = await wallet();

console.log("\n== refusals before the chain is touched");
let r = await post({ call: "transfer", to: friend.address });
check("unknown call refused (400)", r.status === 400 && r.json.code === "BAD_REQUEST", r);
r = await post({ call: "paySeat", bookingId: "1", auth: { from: "0x12" } });
check("malformed auth refused (400)", r.status === 400, r);
r = await post(await createBody(organiser, 1n, 2, "0.1", 7200));
check("2-hour signature window refused", r.status === 400 && r.json.code === "WINDOW_TOO_LONG", r);
r = await post(await createBody(organiser, 1n, 2, "0.001"));
check("dust seat price refused", r.status === 400 && r.json.code === "PRICE_TOO_LOW", r);
r = await post(await createBody(organiser, 1n, 2, "0.1", 10));
check("signature expiring in 10 s refused (it could expire before it lands)", r.status === 422 && r.json.code === "SIGNATURE_TOO_SHORT", r);

console.log("\n== booking A: 2 seats, the friend's payment confirms it");
const bodyA = await createBody(organiser, 1n, 2);
r = await post(bodyA);
check("organiser opens booking A gaslessly", r.status === 200 && r.json.status === "success" && !!r.json.bookingId, r);
const idA = BigInt(r.json.bookingId);
r = await post(bodyA);
check("replaying the same create is refused in simulation", r.status === 422 && r.json.code === "WOULD_REVERT", r);

const wrong = await seatBody(friend, idA);
wrong.auth.value = parseUnits("0.2", 6).toString();
r = await post(wrong);
check("signed amount != seat price is explained", r.status === 422 && r.json.code === "AMOUNT_MISMATCH", r);

const stranger = privateKeyToAccount(generatePrivateKey());
const forged = await seatBody(friend, idA);
forged.auth.from = stranger.address; // friend's signature, someone else's wallet
r = await post(forged);
check("signature from the wrong wallet refused in simulation", r.status === 422 && r.json.code === "WOULD_REVERT", r);

// Junk in the friend's name (someone else's signature) must not lock the friend out.
const junkCodes: number[] = [];
for (let i = 0; i < 8; i++) {
  const junk = await seatBody(stranger, idA);
  junk.auth.from = friend.address;
  junkCodes.push((await post(junk)).status);
}
check("8 forged requests in the friend's name are refused in simulation", junkCodes.every((c) => c === 422), junkCodes);

const venueBefore = await balance((await booking(idA)).payout);
r = await post(await seatBody(friend, idA));
check("friend pays the last seat, booking confirms in the same tx", r.status === 200 && r.json.confirmed === true, r);
check("venue received 0.2 tUSD8", (await balance((await booking(idA)).payout)) - venueBefore === parseUnits("0.2", 6));
check("friend still has 0 gas token", (await client.getBalance({ address: friend.address })) === 0n);
check("only the 2 successful requests cost the relayer gas", (await sent()) - startNonce === 2, { sent: (await sent()) - startNonce });

console.log("\n== booking B: 3 seats, gasless cancels");
const orgB = await wallet();
const friendB = await wallet();
r = await post(await createBody(orgB, 1n, 3));
const idB = BigInt(r.json.bookingId);
r = await post(await seatBody(friendB, idB));
check("friend B pays", r.status === 200 && r.json.confirmed !== true, r);
r = await post(await actionBody(friendB, ActionKind.CancelBooking, idB));
check("a friend can't cancel the whole booking", r.status === 422 && r.json.code === "WOULD_REVERT", r);
const fbBefore = await balance(friendB.address);
r = await post(await actionBody(friendB, ActionKind.CancelSeat, idB));
check("friend B cancels their seat by signature, refunded", r.status === 200 && (await balance(friendB.address)) - fbBefore === parseUnits("0.1", 6), r);
r = await post(await actionBody(orgB, ActionKind.CancelBooking, idB));
check("organiser cancels booking B by signature", r.status === 200 && (await booking(idB)).status === BookingStatus.Cancelled, r);

console.log("\n== booking C: venue 2 (2 min hold), expiry");
const orgC = await wallet();
r = await post(await createBody(orgC, 2n, 2));
const idC = BigInt(r.json.bookingId);
r = await post({ call: "expire", bookingId: idC.toString() });
check("expire before the deadline refused", r.status === 422 && /deadline/i.test(r.json.error), r);
const friendC = await wallet();
const deadlineC = (await booking(idC)).deadline;
await test.setNextBlockTimestamp({ timestamp: deadlineC - 20n });
await test.mine({ blocks: 1 });
r = await post(await seatBody(friendC, idC));
check("seat payment 20 s before the deadline refused (it could land too late)", r.status === 422 && r.json.code === "TOO_CLOSE_TO_DEADLINE", r);
await test.increaseTime({ seconds: 130 });
await test.mine({ blocks: 1 });
const ocBefore = await balance(orgC.address);
r = await post({ call: "expire", bookingId: idC.toString() });
check("anyone's expire after the deadline refunds the organiser", r.status === 200 && (await balance(orgC.address)) - ocBefore === parseUnits("0.1", 6), r);
r = await post({ call: "claimRefund", account: orgC.address });
check("claimRefund with nothing owed refused", r.status === 422 && /no refund/i.test(r.json.error), r);

console.log("\n== relayer out of gas");
const orgD = await wallet();
const real = await client.getBalance({ address: relayer });
await test.setBalance({ address: relayer, value: parseEther("0.001") });
const before = await sent();
r = await post(await createBody(orgD, 1n, 2));
check("says 'out of gas' honestly and sends nothing", r.status === 503 && r.json.code === "RELAYER_OUT_OF_GAS" && (await sent()) === before, r);
const st = await (await fetch(`${RELAY}?chainId=${AEVUM_FORK_CHAIN_ID}`)).json();
check("GET reports outOfGas", st.outOfGas === true, st);
await test.setBalance({ address: relayer, value: real });

console.log("\n== per-signer daily cap (lowered to 4 for this test)");
const orgE = await wallet();
const looper = await wallet();
r = await post(await createBody(orgE, 1n, 3));
const idE = BigInt(r.json.bookingId);
const loop: string[] = [];
for (let i = 0; i < 2; i++) {
  loop.push((await post(await seatBody(looper, idE))).json.status);
  loop.push((await post(await actionBody(looper, ActionKind.CancelSeat, idE))).json.status);
}
check("pay/cancel/pay/cancel all go through", loop.every((x) => x === "success"), loop);
r = await post(await seatBody(looper, idE));
check("the 5th successful request from one signer in a day is refused", r.status === 429 && r.json.code === "SIGNER_DAILY_LIMIT", r);

console.log("\n== per-IP limit can't be dodged with X-Forwarded-For");
const ipCodes: number[] = [];
for (let i = 0; i < 45; i++) {
  ipCodes.push((await post({ call: "nope" }, { "x-test-ip": "203.0.113.7", "x-forwarded-for": `198.51.100.${i}` })).status);
}
check("rotating X-Forwarded-For still hits the limit on the trusted IP", ipCodes.includes(429) && ipCodes.indexOf(429) === 40, ipCodes.indexOf(429));

console.log("\n== body size cap");
let res = await fetch(RELAY, { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "big-1" }, body: "x".repeat(60_000) });
check("60 KB body refused (413)", res.status === 413, res.status);
const chunked = new ReadableStream({
  start(c) {
    for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode("x".repeat(1024)));
    c.close();
  },
});
res = await fetch(RELAY, { method: "POST", headers: { "content-type": "application/json", "x-test-ip": "big-2" }, body: chunked, duplex: "half" } as RequestInit);
check("20 KB streamed body without content-length refused (413)", res.status === 413, res.status);

console.log("\n== network faults after sending");
const orgF = await wallet();
await setFault("dropSendReply");
r = await post(await createBody(orgF, 1n, 2));
await setFault("pass");
const sentF = r.json.hash ? await client.getTransactionReceipt({ hash: r.json.hash }).catch(() => undefined) : undefined;
check("reply to the send is lost: says 'may have gone through' with the hash, never 'not sent'", r.status === 200 || (r.status === 202 && r.json.status === "unknown"), r);
check("...and that hash really is mined", sentF?.status === "success", { hash: r.json.hash });
const orgG = await wallet();
await setFault("failReceipts");
const pending = post(await createBody(orgG, 1n, 2));
await new Promise((ok) => setTimeout(ok, 4_000));
await setFault("pass");
r = await pending;
check("receipt polling fails for 4 s: it keeps polling and reports success", r.status === 200 && r.json.status === "success", r);

console.log(`\n${failures === 0 ? "all checks passed" : `${failures} FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
