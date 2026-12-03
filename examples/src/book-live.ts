/**
 * A real FullHouse booking through the relayer (POST /api/relay). Nobody but the relayer pays gas.
 *
 *   pnpm dev                                # the app, with RELAYER_PRIVATE_KEY in web/.env.local
 *   pnpm example book-live                  # FLOW=confirm: organiser + friend fill a 2-seat booking at venue 1
 *   FLOW=expire pnpm example book-live      # 3 seats at venue 2 (2 min hold), 2 paid, wait, expire: both refunded
 *
 * Wallets (examples/.env): BUYER_KEY is the organiser, FRIEND_KEY the friend; neither needs any tQDAY.
 * If the friend has no tUSD8, the buyer first sends it 0.2 with a gasless EIP-3009 transferWithAuthorization,
 * submitted by RELAYER_KEY. Prints a block for docs/PROOF.md at the end.
 */
import { createWalletClient, formatUnits, http, keccak256, parseUnits, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumTestnet, authorizationWindow, eip3009Abi, erc20Abi, tusd8Domain, TUSD8_ADDRESS, txUrl } from "@aevum-kit/aevum";
import { BookingStatus, FULLHOUSE_AEVUM, fullHouseAbi, prepareCreate, prepareSeat, refFromText } from "@full-house/fullhouse";
import { connect, requiredKey } from "./env";

const RELAY = process.env.RELAY_URL ?? "http://localhost:3000/api/relay";
const FLOW = process.env.FLOW === "expire" ? "expire" : "confirm";
const PRICE = parseUnits(process.env.PRICE ?? "0.1", 6);
const fh = FULLHOUSE_AEVUM.address;

const { client, chain, rpcUrl } = await connect();
const organiser = privateKeyToAccount(requiredKey("BUYER_KEY"));
const friend = privateKeyToAccount(requiredKey("FRIEND_KEY"));
const link = (hash: string) => (chain.id === aevumTestnet.id ? txUrl(hash) : hash);
const units = (v: bigint) => `${formatUnits(v, 6)} tUSD8`;
const balance = (a: Address) => client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a] });

async function post(body: Record<string, unknown>) {
  const res = await fetch(RELAY, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId: chain.id, ...body }) });
  const json = (await res.json()) as Record<string, any>;
  if (res.status !== 200 || json.status !== "success") {
    console.error(`Relayer said ${res.status}:`, json);
    process.exit(1);
  }
  return json;
}

async function auth(acct: PrivateKeyAccount, p: { validAfter: bigint; validBefore: bigint; typedData: any }) {
  const signature = await acct.signTypedData(p.typedData);
  return { from: acct.address, validAfter: `${p.validAfter}`, validBefore: `${p.validBefore}`, value: `${p.typedData.message.value}`, signature };
}

async function gasState(a: Address) {
  const [wei, nonce] = await Promise.all([client.getBalance({ address: a }), client.getTransactionCount({ address: a })]);
  return `${wei} wei tQDAY, nonce ${nonce}`;
}

// ---- fund the friend if needed (gasless for the buyer too)
if ((await balance(friend.address)) < PRICE) {
  const relayer = createWalletClient({ account: privateKeyToAccount(requiredKey("RELAYER_KEY")), chain, transport: http(rpcUrl, { timeout: 60_000 }) });
  const value = parseUnits("0.2", 6);
  const nonce = keccak256(toHex(`fund-friend-${Date.now()}`)) as Hex;
  const w = authorizationWindow(600);
  const sig = await organiser.signTypedData({
    domain: tusd8Domain(chain.id, TUSD8_ADDRESS),
    types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
    primaryType: "TransferWithAuthorization",
    message: { from: organiser.address, to: friend.address, value, validAfter: w.validAfter, validBefore: w.validBefore, nonce },
  });
  const r = `0x${sig.slice(2, 66)}` as Hex, s = `0x${sig.slice(66, 130)}` as Hex, v = parseInt(sig.slice(130, 132), 16);
  const hash = await relayer.writeContract({ address: TUSD8_ADDRESS, abi: eip3009Abi, functionName: "transferWithAuthorization", args: [organiser.address, friend.address, value, w.validAfter, w.validBefore, nonce, v, r, s], type: "legacy" });
  await client.waitForTransactionReceipt({ hash });
  console.log(`Funded friend with ${units(value)} from the buyer (gasless): ${link(hash)}`);
}

console.log(`Organiser ${organiser.address}: ${units(await balance(organiser.address))}, ${await gasState(organiser.address)}`);
console.log(`Friend    ${friend.address}: ${units(await balance(friend.address))}, ${await gasState(friend.address)}`);
const friendGasBefore = await gasState(friend.address);

// ---- organiser opens the booking and pays their seat
const venueId = FLOW === "confirm" ? 1n : 2n;
const seats = FLOW === "confirm" ? 2 : 3;
const ref = refFromText(FLOW === "confirm" ? "Table 4, Sat 8pm" : "Room B, Sun 3pm");
const pc = await prepareCreate({ client, fullHouse: fh, organiser: organiser.address, venueId, seatPrice: PRICE, seats, ref });
const created = await post({ call: "createBooking", venueId: `${venueId}`, seatPrice: `${PRICE}`, seats, ref, salt: pc.salt, auth: await auth(organiser, pc) });
const id = BigInt(created.bookingId);
console.log(`\nBooking #${id} opened at venue ${venueId} (${seats} seats × ${units(PRICE)}): ${link(created.hash)}`);

// ---- friend pays their seat
const ps = await prepareSeat({ client, fullHouse: fh, bookingId: id, payer: friend.address });
const paid = await post({ call: "paySeat", bookingId: `${id}`, auth: await auth(friend, ps) });
console.log(`Friend paid seat 2${paid.confirmed ? ", booking CONFIRMED and venue paid in the same tx" : ""}: ${link(paid.hash)}`);

let expired: Record<string, any> | undefined;
if (FLOW === "expire") {
  const b = await client.readContract({ address: fh, abi: fullHouseAbi, functionName: "getBooking", args: [id] });
  for (;;) {
    const now = (await client.getBlock()).timestamp;
    if (now >= b.deadline) break;
    process.stdout.write(`\rWaiting for the deadline: ${b.deadline - now}s left `);
    await new Promise((r) => setTimeout(r, 5_000));
  }
  console.log();
  expired = await post({ call: "expire", bookingId: `${id}` });
  console.log(`Expired, everyone refunded: ${link(expired.hash)}`);
}

const b = await client.readContract({ address: fh, abi: fullHouseAbi, functionName: "getBooking", args: [id] });
const statusName = Object.entries(BookingStatus).find(([, v]) => v === b.status)?.[0];
console.log(`\nBooking #${id} status: ${statusName}`);
console.log(`Friend gas before: ${friendGasBefore}; after: ${await gasState(friend.address)}`);
console.log(`Organiser after: ${units(await balance(organiser.address))}; friend after: ${units(await balance(friend.address))}`);

console.log("\n---- for docs/PROOF.md");
console.log(`| Booking | #${id}, venue ${venueId}, ${seats} seats × ${units(PRICE)}, final status ${statusName} |`);
console.log(`| Open + organiser's seat | [\`${created.hash}\`](${txUrl(created.hash)}) (block ${created.block}) |`);
console.log(`| Friend's seat${paid.confirmed ? " + venue paid" : ""} | [\`${paid.hash}\`](${txUrl(paid.hash)}) (block ${paid.block}) |`);
if (expired) console.log(`| Expire + refunds | [\`${expired.hash}\`](${txUrl(expired.hash)}) (block ${expired.block}) |`);
