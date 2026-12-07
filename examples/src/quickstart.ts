/**
 * The Full House SDK end to end, on a local fork of Aevum testnet (the README quotes the middle of this file).
 * A two-seat booking opens at Sixth Row Cinema, a friend pays the last seat, and the venue is paid in that same
 * transaction. Neither payer holds any gas: a third account submits their signatures, as the app's relayer does.
 *
 *   make fork                    # in another shell: Aevum copy on 127.0.0.1:8555 (chain 440050)
 *   pnpm example quickstart
 *
 * Every wallet is random and funded on the fork only (anvil's cheat RPCs). Nothing here touches the real testnet:
 * the script refuses to run unless the RPC is the fork.
 */
import { createPublicClient, createWalletClient, http, parseEventLogs, parseUnits, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { AEVUM_FORK_CHAIN_ID, aevumFork, erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { BookingStatus, FULLHOUSE_AEVUM, fullHouseAbi, prepareCreate, prepareSeat, refFromText, toAuth } from "@full-house/fullhouse";

const rpc = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8555";
const client = createPublicClient({ chain: aevumFork, transport: http(rpc) });
if ((await client.getChainId()) !== AEVUM_FORK_CHAIN_ID) throw new Error(`${rpc} is not \`make fork\` (chain ${AEVUM_FORK_CHAIN_ID}).`);

// ---- fork-only setup: random wallets, tUSD8 for the payers, gas for the submitter only
const TUSD8_MASTER_MINTER: Address = "0x4d4b7031D35B74215bebe33F6AF6e682Ea99d0b1";
const anvil = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
const organiser = privateKeyToAccount(generatePrivateKey());
const friend = privateKeyToAccount(generatePrivateKey());
const relayer = createWalletClient({ account: privateKeyToAccount(generatePrivateKey()), chain: aevumFork, transport: http(rpc) });
await anvil("anvil_setBalance", [relayer.account.address, "0x8ac7230489e80000"]);
await anvil("anvil_setBalance", [TUSD8_MASTER_MINTER, "0x8ac7230489e80000"]);
await anvil("anvil_impersonateAccount", [TUSD8_MASTER_MINTER]);
const minter = createWalletClient({ account: TUSD8_MASTER_MINTER, chain: aevumFork, transport: http(rpc) });
const mintAbi = [
  { type: "function", name: "configureMinter", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;
await client.waitForTransactionReceipt({ hash: await minter.writeContract({ address: TUSD8_ADDRESS, abi: mintAbi, functionName: "configureMinter", args: [TUSD8_MASTER_MINTER, 10n ** 15n] }) });
for (const who of [organiser.address, friend.address]) {
  await client.waitForTransactionReceipt({ hash: await minter.writeContract({ address: TUSD8_ADDRESS, abi: mintAbi, functionName: "mint", args: [who, parseUnits("1", 6)] }) });
}

const balance = (a: Address) => client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const fullHouse = FULLHOUSE_AEVUM.address;
const venueId = 3n; // Sixth Row Cinema
const venue = await client.readContract({ address: fullHouse, abi: fullHouseAbi, functionName: "getVenue", args: [venueId] });
const venueBefore = await balance(venue.payout);

// ---- the SDK: each person signs exactly one payment; anyone with gas submits it
const seatPrice = parseUnits("0.10", 6); // tUSD8 has 6 decimals
const ref = refFromText("Screen 1, Fri 7pm");

// 1. The organiser opens a 2-seat booking and pays their own seat, in one signature.
const open = await prepareCreate({ client, fullHouse, organiser: organiser.address, venueId, seatPrice, seats: 2, ref });
const openSig = await organiser.signTypedData(open.typedData);
const created = await relayer.writeContract({
  address: fullHouse, abi: fullHouseAbi, functionName: "createBooking",
  args: [venueId, seatPrice, 2, ref, open.salt, toAuth(organiser.address, open.validAfter, open.validBefore, openSig)],
});
const [{ args: { bookingId } }] = parseEventLogs({ abi: fullHouseAbi, eventName: "BookingCreated", logs: (await client.waitForTransactionReceipt({ hash: created })).logs });

// 2. A friend pays the last seat. The same transaction confirms the booking and pays the venue.
const seat = await prepareSeat({ client, fullHouse, bookingId, payer: friend.address });
const seatSig = await friend.signTypedData(seat.typedData);
const paid = await relayer.writeContract({
  address: fullHouse, abi: fullHouseAbi, functionName: "paySeat",
  args: [bookingId, toAuth(friend.address, seat.validAfter, seat.validBefore, seatSig)],
});
const receipt = await client.waitForTransactionReceipt({ hash: paid });
const [confirmed] = parseEventLogs({ abi: fullHouseAbi, eventName: "BookingConfirmed", logs: receipt.logs });
// ---- end of the SDK part

// ---- check what happened, and fail loudly if any of it didn't
const booking = await client.readContract({ address: fullHouse, abi: fullHouseAbi, functionName: "getBooking", args: [bookingId] });
const venueGot = (await balance(venue.payout)) - venueBefore;
const payerGas = [await client.getBalance({ address: organiser.address }), await client.getBalance({ address: friend.address })];
const checks: [string, boolean][] = [
  ["booking is Confirmed", booking.status === BookingStatus.Confirmed],
  ["BookingConfirmed emitted in the last seat's transaction", confirmed?.args.amount === 2n * seatPrice],
  ["venue payout received 0.20 tUSD8", venueGot === 2n * seatPrice],
  ["neither payer ever held gas", payerGas.every((g) => g === 0n)],
];
console.log(`Booking #${bookingId} at ${venue.name}: opened in ${created}, filled and paid out in ${paid}`);
for (const [what, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
