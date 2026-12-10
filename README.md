# Full House

**Group checkout for venues. Everyone pays their own seat; the venue gets paid when it's a full house, or everyone's
refunded.**

You booked for six, paid for everyone, and two of them never paid you back. Full House moves the split to the
venue's checkout, before anyone fronts the bill. The venue puts one "Book as a group" link on its site. The organiser
opens a group booking and pays their own seat. Each friend pays their own seat from the link on their phone, with no
gas token. The contract holds every share, and the venue is paid the full amount in the same transaction as the last
seat. If the venue's hold window runs out first, everyone is refunded.

- **For venues:** a link or a button for their own site, terms they set (how long seats are held, whether an
  organiser may cover missing seats), and payment in full or not at all. Developers can build the same checkout into
  their own site with the [SDK](#build-it-into-your-own-checkout-sdk).
- **Start here, as a friend would:** https://usefullhouse.vercel.app/demo/sixth-row-cinema, a made-up cinema's site.
  Press "Book as a group" on any screening.
- **The app itself:** https://usefullhouse.vercel.app (QDay Aevum testnet, test tUSD8)
- **Contract:** FullHouse [`0xd06bcC42EC9Ce7BD5aedebD4C6d9D870713458e4`](https://explorer-test.qday.info/address/0xd06bcC42EC9Ce7BD5aedebD4C6d9D870713458e4) on Aevum testnet (chain 44005). Immutable: no owner, no admin, no upgrade path.
- **What a venue sees:** https://usefullhouse.vercel.app/venue/3
- **On-chain evidence:** [docs/PROOF.md](docs/PROOF.md), every flow run live with its transactions
- **Tests:** 60 Foundry unit tests and 5 invariants for FullHouse; 17 of 17 negative controls caught
- Jump to: [Submission checklist](#submission-checklist), [Claims to code](#claims-to-code), [Safety, trust and controls](#safety-trust-and-controls), [Verify it yourself](#verify-it-yourself)

![The desktop view: a short guide and the "View as" switch beside a live phone showing a full booking at Sixth Row Cinema, stamped Full house, with the seat the organiser covered and the friend who paid it back](docs/assets/desktop-booking.png)

> Built for the [QDay Aevum Builder Challenge #1](https://dorahacks.io/hackathon/qday) (16 November to 11 December
> 2026), **Decentralized Payments** track. It runs on Aevum testnet with
> the tUSD8 test token. It hasn't been audited. Don't use it with real funds.

## Submission checklist

| Requirement | Proof |
| --- | --- |
| Open-source code | This repository, MIT licensed. Contract: [`contracts/src/FullHouse.sol`](contracts/src/FullHouse.sol). App: [`web/`](web/). SDK: [`packages/fullhouse/`](packages/fullhouse/). |
| Aevum integration | FullHouse is deployed on Aevum testnet at `0xd06bcC42EC9Ce7BD5aedebD4C6d9D870713458e4` and settles in tUSD8 with EIP-3009 signed payments. Live runs with transaction hashes: [docs/PROOF.md](docs/PROOF.md). |
| Live deployment | https://usefullhouse.vercel.app, on Aevum testnet. Setup to run it yourself: [Run it locally](#run-it-locally). |
| Documentation | The problem: above, with [evidence](#evidence-and-prior-art). Architecture and workflows: [How it works](#how-it-works). Aevum specifics: [Aevum integration](#aevum-integration). Reproduce it: [Reproduce on a local fork](#reproduce-on-a-local-fork). Limits: [Honest limits](#honest-limits). Technologies: [Built with](#built-with). Third-party licences: [NOTICE.md](NOTICE.md). |
| Demo video | https://youtu.be/EYDpZ-0N_9Q |
| Images | Logo, banners, cover and screenshots for the listing: [docs/submission/](docs/submission/). |

## Try it

Open the [live demo](https://usefullhouse.vercel.app) and pick who you are with **Switch** (on a phone) or **View
as** (on a desktop):

- **Demo people (Nanret, Musa, Ada).** Test wallets whose keys the app's server holds, so you can play every role
  without a wallet. They hold a little test tUSD8 and are rate-limited.
- **Your own wallet.** Connect MetaMask (or any browser wallet) on QDay Aevum testnet. You sign every payment
  yourself and never need the gas token: Full House's relayer sends the transaction. Get test tUSD8 from the
  [QDay faucet](https://faucet.qday.info/en).

1. **Open a booking** as Nanret at Sixth Row Cinema. Nanret pays her own seat as she opens it.
2. **Pay seats** as Musa and Ada from the same page. When the last seat is paid, the Full house stamp lands and the
   cinema is paid in that same transaction. The card links the transaction.
3. **Let one run out.** Open a booking at the Last-Minute Escape Room (2-minute hold) and leave a seat empty. When
   the hold ends, anyone can press **Refund everyone**, and every payer gets their money back in one transaction.
4. **Cover and get paid back.** At a venue that allows it, the organiser can cover the missing seats to confirm the
   booking now, tag the friend who owes for one, and that friend settles it in one tap.
5. **See the venue's side** at [`/venue/3`](https://usefullhouse.vercel.app/venue/3) (or **Run a venue** on the
   welcome screen): its bookings, each payout with the transaction that paid it, and a "Book as a group" link and
   button for the venue's own site.
6. **Start where a friend would,** on a venue's website: the made-up
   [Sixth Row Cinema](https://usefullhouse.vercel.app/demo/sixth-row-cinema) has a "Book as a group" button on
   each screening, which opens a booking with the screening and seat price filled in.

<p>
  <img src="docs/assets/phone-open.png" alt="An open booking on a phone: Sixth Row Cinema, 1 of 4 seats paid, the organiser's seat filled in brass under a curved screen line, and a Share the link button" width="300">
  &nbsp;
  <img src="docs/assets/phone-venue.png" alt="The venue page on a phone: Sixth Row Cinema's hold window, listed seat price, payout wallet, and its Book as a group link carrying that price" width="300">
</p>

## Claims to code

Every rule below is enforced by the contract, not the app. Code is in
[`contracts/src/FullHouse.sol`](contracts/src/FullHouse.sol); tests are in
[`contracts/test/FullHouse.t.sol`](contracts/test/FullHouse.t.sol),
[`ReviewRegressions.t.sol`](contracts/test/ReviewRegressions.t.sol) and
[`invariant/FullHouseInvariant.t.sol`](contracts/test/invariant/FullHouseInvariant.t.sol).

| Claim | Where it is enforced | Test that proves it |
| --- | --- | --- |
| The venue is paid in the same transaction as the last seat, exactly once | `paySeat` confirms the booking when the last seat is in and transfers the whole amount to the payout | `test_pay_lastSeatPaysVenueInSameTx`, `invariant_2_venuePaidExactlyOnceWhenFull` |
| Every share in escrow is accounted for, and none leaks | Seat money is held per payer until it is paid out or refunded | `invariant_1_escrowFullyAccounted`, `invariant_5_noShareLeaks` |
| If the hold runs out, anyone can refund everyone in one transaction | `expire`, callable by anyone after the deadline | `test_expire_refundsEveryoneInOneTx`, `test_expire_reverts` |
| No seat can be paid after the deadline | `paySeat` checks the deadline fixed at creation | `test_pay_revertsAtAndAfterDeadline`, `invariant_4_noPaymentAfterDeadline` |
| A finished booking stays finished | Confirmed, expired and cancelled are final states | `invariant_3_finalStatesAreFinal`, `test_cancelledBookingCannotConfirm`, `test_confirmedBookingCannotExpire` |
| Payers need no gas token | Payments are EIP-3009 `receiveWithAuthorization` signatures that a relayer submits | `test_pay_relayerSubmitsForPayer`; live, with a payer holding 0 tQDAY: [PROOF §0](docs/PROOF.md) |
| A payment signature works for one booking and its exact terms | The seat nonce commits to a hash of the booking's terms, not just its number | `test_pay_signatureBoundToOneBooking`, `test_review_F1_seatSignatureForFutureIdCannotFillAnotherBooking`, `test_review_F1_seatSignatureBoundToTermsNotJustId` |
| A venue can't change its terms or payout after the organiser signs | The create nonce binds the venue's hold window, cover rule and payout; payout is fixed at creation | `test_review_F3_venueCannotChangeTermsAfterOrganiserSigns`, `test_review_F3_payoutChangeAfterSigningAlsoInvalidates`, `test_review_payoutFixedAtCreation` |
| Cancelling refunds straight away | `cancelSeat` refunds the friend; `cancelBooking` refunds every payer | `test_cancelSeat_refundsAndReopens`, `test_cancelBooking_refundsEveryone` |
| Signed actions can't be replayed or altered | `executeAction`: EIP-712, per-signer nonce, deadline, booking hash | `test_action_replayOfUsedActionFails`, `test_action_replayWithBumpedNonceFails`, `test_action_tamperedFieldsFail`, `test_action_wrongSignerFails` |
| Covering seats and IOUs: the friend's repayment goes to the organiser | `coverRemaining`, `assignIou`, `settleIou` | `test_cover_paysRestAndConfirms`, `test_iou_assignAndSettle`, `test_iou_wrongSignerCannotSettle` |
| One blocked payer can't hold up everyone else's refund | A refund that fails becomes a credit the payer can claim later | `test_refund_blacklistedPayerGetsCreditOthersStillRefunded` |

## Safety, trust and controls

- **The contract can't be changed.** FullHouse has no owner, no admin and no upgrade path. The deployed bytecode
  matches a local build of commit `0e4cb61` byte for byte, apart from its immutables ([PROOF.md](docs/PROOF.md)).
- **Money only moves the ways listed above.** A seat payment goes to escrow. From there it can only go to the
  venue's payout (fixed when the booking was created) when the booking is full, or back to the payer. An IOU
  repayment goes to the organiser.
- **The relayer can't take or redirect funds.** It only submits signatures the payer made for an exact amount, to
  this contract, for one booking. It can refuse to submit a cancel, but anyone can call `expire`, so a relayer that
  censors can at worst delay a refund to the booking's deadline.
- **The relayer simulates every transaction before sending it** and refuses anything that would revert. It
  rate-limits per IP and per signer, caps each signer per day, and in production refuses requests unless the host
  says which header carries the real client IP ([`web/.env.example`](web/.env.example)).
- **Tests that test the rules.** [`contracts/test/negative-controls.sh`](contracts/test/negative-controls.sh) breaks
  the contract on purpose, one rule at a time, and checks that the test written for that rule fails. All 17
  mutations are caught. One earlier run found a gap: dropping the nonce from the signed digest passed every test,
  so `test_action_replayWithBumpedNonceFails` was added.
- **Reviewed before deploy.** A security review of the contract before its only deployment found one medium and two
  low issues (a seat signature that could fill another booking, a counter that could overflow after 256 cancels, and
  venue terms that could change after signing). All three were fixed and have regression tests in
  [`ReviewRegressions.t.sol`](contracts/test/ReviewRegressions.t.sol). A review of the relayer found four medium
  issues and one low, all fixed.

**The judging criteria's controls, mapped to what's here.** "Contract" and "token" rows are enforced on-chain.
"Relayer policy (off-chain)" rows are settings on our server: they protect the service, and a different relayer
could drop them, but no relayer can move money without a signature.

| Control | What Full House does | Enforced by |
| --- | --- | --- |
| Session keys | We don't use session keys. The equivalent control here is a signature for one exact amount, one booking and one time window. | Token (EIP-3009) and contract |
| Spending limits | A payment signature moves one seat's price (or the exact missing seats, or the exact IOU) to the FullHouse contract and nowhere else. A seat signature only fits the booking whose terms it was signed for. | Token and contract |
| Expiry | Payment signatures expire at `validBefore` (the SDK default is 10 minutes, by the chain's clock). Signed actions have their own deadline. A booking's hold deadline is fixed when it opens. | Token and contract |
| Expiry, server side | The relayer refuses any signature valid for more than an hour. | Relayer policy (off-chain) |
| Least privilege | The relayer only submits what someone signed. The contract has no owner, admin or upgrade path. | Contract |
| Revocation | A friend cancels their seat and is refunded in that transaction. The organiser cancels the booking and everyone is refunded. An unsent signature simply expires. | Contract |
| Spend caps per person | Defaults, configurable: per signer 6 a minute and 30 a day, per IP 20 a minute, 500 transactions a day in all, and caps on gas price and gas. A signer whose transaction passes simulation and then reverts on-chain is refused for 24 hours, and its IP for an hour. | Relayer policy (off-chain) |
| Review before approval | Each signature is EIP-712 typed data, so the wallet shows the amount and the contract before you sign. The app's button names the amount ("Pay my seat · 0.10 tUSD8"). | Wallet and app |
| Smart accounts | EIP-1271 contract wallets can pay a seat and sign actions, tested against the real tUSD8 on a fork. | Token and contract |
| Audit trail | Every state change emits an event (`BookingCreated`, `SeatPaid`, `BookingConfirmed`, `Refunded`, `IouSettled` and others). Every action in the app links its transaction, and a venue's page lists each payout. | Contract and app |
| Identity primitives (ERC-8004) | Not used. People are wallet addresses. | Not built |

**Status: built, held by the server, not solved.**

- **Built and live on testnet:** the contract and every flow above, the relayer, the app on phones and desktop, and
  the venue page.
- **Held by the server:** the demo people's keys, so anyone can try every role without a wallet. They are throwaway
  test wallets with a little tUSD8. Your own wallet signs everything itself.
- **Not solved:** no external audit. The relayer's rate limits live in memory per server instance, which is fine
  for a testnet demo and not for production. Venue names aren't unique on-chain, so a venue's link pins its number.

## How it works

```mermaid
flowchart LR
  O([Organiser]) -- "opens a booking,<br/>signs terms + own seat" --> L[[Booking link]]
  L --> F([Friends])
  O -- signed request --> R
  F -- "each signs one seat<br/>(no gas token)" --> R["Relayer<br/>/api/relay<br/>simulates, then pays gas"]
  R -- "createBooking / paySeat /<br/>executeAction / expire" --> C{{"FullHouse contract<br/>escrow per payer"}}
  C -- "receiveWithAuthorization<br/>pulls each share" --> T[(tUSD8)]
  C -- "last seat paid:<br/>whole amount, same tx" --> V([Venue payout])
  C -. "hold ran out or cancelled:<br/>refund every payer" .-> F
```

**One contract, one SDK, one app.**

- **[`FullHouse.sol`](contracts/src/FullHouse.sol)** holds venues (payout address, hold window, whether organisers
  can cover seats) and bookings (seat price, seats, deadline, who paid). It takes payments as tUSD8 EIP-3009
  `receiveWithAuthorization` signatures, and other actions (cancel, tag an IOU) as EIP-712 signed messages, so no
  one but the relayer ever needs gas.
- **[`packages/fullhouse`](packages/fullhouse/)** is a TypeScript SDK: the ABI, the deployment, and functions that
  build exactly what each person signs.
- **[`web/`](web/)** is a Next.js app. Phones get the app full screen; desktops see it inside a live phone frame.
  `/api/relay` checks and sends signed requests; `/api/demo` signs as a demo person. Everything shown is read from
  the chain.

**Workflows.**

1. **Open.** The organiser picks a venue, seats and price, and signs two things: the booking's terms and the payment
   for their own seat. The relayer sends `createBooking`. The hold deadline is set from the venue's hold window.
2. **Pay.** A friend opens the link and signs a payment of exactly one seat. The relayer sends `paySeat`, and the
   seat money is held in the contract.
3. **Confirm.** The payment that fills the last seat also sends the whole amount to the venue's payout, in the same
   transaction.
4. **Expire.** If the deadline passes first, anyone calls `expire`, which refunds every payer in one transaction.
5. **Cancel.** A friend can cancel their seat (refunded at once, the seat reopens); the organiser can cancel the
   whole booking (everyone refunded).
6. **Cover and IOU.** Where the venue allows it, the organiser pays the missing seats to confirm now, tags who owes
   for them, and each friend settles straight to the organiser.

## Build it into your own checkout (SDK)

[`packages/fullhouse`](packages/fullhouse/) builds exactly what each person signs. It reads the amount, nonce and
booking terms from the chain and returns EIP-712 typed data; it never signs or sends anything itself. This is the
core of [`examples/src/quickstart.ts`](examples/src/quickstart.ts), copied here unchanged (CI checks that it matches,
and runs the whole file on a fork of Aevum on every push):

<!-- quickstart -->
```ts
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
```

`client` is a viem public client, `organiser` and `friend` are viem accounts, and `relayer` is any wallet client
with gas (the app's relayer does this job). Run it yourself with no testnet funds:

```sh
make fork                  # in another shell: a local copy of Aevum testnet
pnpm example quickstart    # random wallets, funded on the fork only
```

Expected output, from a run on 2026-12-07:

```
Booking #16 at Sixth Row Cinema: opened in 0xb9fa…131e, filled and paid out in 0x62a4…9c3f
ok   booking is Confirmed
ok   BookingConfirmed emitted in the last seat's transaction
ok   venue payout received 0.20 tUSD8
ok   neither payer ever held gas
```

The same SDK has `prepareCover` (the organiser pays the missing seats), `prepareSettle` (a friend repays an IOU) and
`prepareAction` (signed cancels and IOU tags, sent to `executeAction`). Contract errors come back as plain sentences
from `explainFullHouseError`.

## Aevum integration

What Full House relies on from the platform, and where each is checked:

- **tUSD8 EIP-3009 `receiveWithAuthorization`.** Every share enters the contract through a payer's signed
  authorisation. Only FullHouse (the `to`) can submit it, so a signature seen in the mempool can't be redirected.
  The relayer pays the gas, so payers never hold tQDAY. Probed live with a zero-gas wallet before any code was
  written ([PROOF §0](docs/PROOF.md)).
- **EIP-1271 smart accounts.** tUSD8 asks a contract payer to validate its own signature, so a smart account can pay
  a seat on the normal `v, r, s` path. FullHouse checks its own signed actions with OpenZeppelin's
  `SignatureChecker`, so the same account can cancel or settle. Both are tested against the real token on a fork:
  `test_fork_smartAccountPaysSeatViaEip1271`, `test_fork_smartAccountRejectsStrangerSignature`.
- **tUSD8's blacklist.** A refund to a blacklisted payer would revert and block everyone else's. It becomes a credit
  instead, tested on the real token: `test_fork_realBlacklistBecomesRefundCredit`.
- **Shanghai EVM.** Aevum has no Cancun opcodes. The contract is built with `evm_version = "shanghai"`, and
  `make build` runs [`tools/check-shanghai.mjs`](tools/check-shanghai.mjs), which fails on `TLOAD`, `TSTORE`,
  `MCOPY`, `BLOBHASH` or `BLOBBASEFEE` in any bytecode.
- **1,000-block log limit.** Aevum's RPC rejects `eth_getLogs` over more than 1,000 blocks, so history is read in
  chunks ([`packages/aevum/src/logs.ts`](packages/aevum/src/logs.ts), and the app's event lookups in
  [`web/src/lib/reads.ts`](web/src/lib/reads.ts)).
- **From the Aevum Starter Kit:** the chain config, EIP-3009 helpers, chunked log reader, relayer route and Shanghai
  check. See [Built on the Aevum Starter Kit](#built-on-the-aevum-starter-kit).

## Verify it yourself

**Run the tests.** You need [Foundry](https://getfoundry.sh).

```sh
git clone https://github.com/Sammy949/full-house
cd full-house/contracts
forge test --no-match-path "test/fork/*"    # expect: 73 passed. Forge counts the 5 invariants as one suite; 11 are the kit's Checkout
bash test/negative-controls.sh              # expect: 17 caught, 0 missed
```

**Check the transactions.** These are from [docs/PROOF.md](docs/PROOF.md); open each on the explorer.

| What | Transaction |
| --- | --- |
| A payer with 0 tQDAY pays 0.5 tUSD8 through the relayer | [`0x32f9e472…53e0a5`](https://explorer-test.qday.info/tx/0x32f9e4723de7cddf5b3e115ac0bcdf4b321cc8a76d11b70b5950a0c9cd53e0a5) |
| The last seat is paid and the venue receives 0.2 tUSD8 in the same transaction | [`0x50998800…6c7c9e`](https://explorer-test.qday.info/tx/0x5099880dd45d691f3366444a212573469d016e348d9ac3db91060851d36c7c9e) |
| The hold runs out; both payers are refunded in one transaction | [`0x8e9917ad…6897c2`](https://explorer-test.qday.info/tx/0x8e9917adc7ef4019ff48150a1db5210aeef024548eeafde2038c4e226f6897c2) |
| The organiser covers the missing seat and the venue is paid | [`0x4f713676…7e9ab3`](https://explorer-test.qday.info/tx/0x4f713676a3b31e81520622271c445b70fc9e0e729e61ff6b17225e46dc7e9ab3) |
| The friend settles the IOU, straight to the organiser | [`0xb6b6cc32…fe6149`](https://explorer-test.qday.info/tx/0xb6b6cc3280f5bba8327b3db83ce9ceb1be5b6795d4293a300ebe287e29fe6149) |

You can make fresh ones on the [live demo](https://usefullhouse.vercel.app); every action links its transaction.

## Evidence and prior art

**The problem is common.** When Airbnb launched split payments in November 2017, built on its acquisition of Tilt,
its own survey of 2,000 US adults found that 38% had not received all the money owed to them from a group trip. It
had tested the feature with over 80,000 groups. To make it work, the organiser could hold a reservation for up to
72 hours while the host's calendar stayed blocked
([Airbnb, 28 Nov 2017](https://news.airbnb.com/airbnb-makes-group-travel-easy-with-global-launch-of-split-payments/)).
Full House keeps the idea and shortens the cost to the venue: shares settle in seconds, the venue sets its own hold
window (1 minute to 24 hours; the demo venues use 2 to 20 minutes), and the contract enforces all-or-nothing.

**Merchants pay for group checkout.** FEVO sells group checkout for live events; its CEO reported an average group
booking of 33 people, against about 2.7 tickets per customer on a site like Live Event
([PYMNTS, 29 Nov 2017](https://www.pymnts.com/?p=438154); the company's own figures). Hands In, a UK provider founded
in 2022, sells split payments to merchants through payment gateways such as
[BridgerPay](https://ibsintelligence.com/ibsi-news/bridgerpay-adds-hands-ins-split-payments-for-optimised-checkout)
and [AsiaPay](https://paydollar.com/en/handsin.html).

**Where Full House differs.** Split-the-bill apps, card-based group checkouts and other on-chain group payments
already exist; the mechanism isn't new. What is different here:

- **Money is held, not promised.** Each share is in escrow the moment it's paid. A split-bill app records who owes
  what. Here the venue is paid from money that is already there.
- **The venue sets the window,** and gets the whole amount in one transfer or nothing. It never chases a share.
- **The organiser has a backstop.** Where the venue allows it, they cover the missing seats and tag who owes, and
  the repayment goes straight to them.
- **No one but the relayer needs gas,** so a friend pays with the one token they hold.

## Business model

**Planned, not built:** venues would pay a small fee on each *confirmed* booking, so they only pay after they've been
paid in full. The fee would also cover the relayer's gas. The contract deployed for this challenge takes no fee.

## Honest limits

- **IOUs are records, not enforceable debt.** The contract records who owes the organiser and lets them settle in
  one tap. Nothing makes them pay.
- **The relayer is a single hosted service.** If it is down, no one can pay or cancel through the app. Refunds
  still happen: anyone with gas can call `expire` on the contract once the hold ends. Its rate limits live in
  memory per server instance.
- **The venues are simulated.** Sixth Row Cinema and the others are demo venues registered on testnet, with payouts
  to a test wallet. No real venue has used it.
- **The venue doesn't set the seat price on-chain.** The organiser chooses it when opening a booking; a venue's link
  can only suggest one. The contract then holds everyone to that price, so nobody can change it after the fact. The
  venue can't refuse a booking on-chain: when the last seat is paid, it receives exactly what the booking says. So it
  should check each booking's terms on its venue page, and handle a mismatch off-chain, the way a merchant would an
  underpaid invoice. Two app behaviours help, and neither is an on-chain rule: a venue's link carries its listed price
  (`?price=`), which the booking form shows fixed; and the venue page flags any booking whose seat price differs from
  the venue's listed price. Listed prices are an app setting
  ([`web/src/lib/listedPrices.ts`](web/src/lib/listedPrices.ts)), one per venue, and anyone can edit a URL.
- **No fee in the contract.** The business model above is planned, not built.
- **Embedded wallets aren't built.** A friend needs a browser wallet or a demo person.
- **Not audited.** It had an internal review before deploy, not an external audit.
- **The token's issuer has power over it.** tUSD8's issuer can pause the token or blacklist addresses. A blacklisted
  payer's refund becomes a credit, so the others are still refunded. While the token is paused, no seat can be paid,
  and refunds become credits that can only be claimed once it is unpaused. A blacklisted venue payout can't be
  paid, so its bookings can only run out and refund.

## Next

- **Embedded wallets.** Today a friend needs a browser wallet, or uses a demo person. With an embedded wallet a
  friend could pay their seat from the shared link with only an email or a passkey.
- **Rate limits in a shared store,** so they hold across server instances.
- **Venue-signed prices.** The venue signs its price and terms, and the contract only accepts bookings that match a
  valid venue signature, which moves price control on-chain. Alongside it, a venue-side cancel, so a venue can refuse
  a booking before it fills and everyone is refunded.
- **Agents as organisers.** Because the SDK returns exactly what a person signs, an assistant could open a group
  booking for its user, and only that user's signature would move their money. Not built.

## Run it locally

```sh
pnpm install
cp web/.env.example web/.env.local   # then fill in the relayer key, and demo keys if you want demo people
pnpm dev                             # http://localhost:3000
```

Each variable is explained in [web/.env.example](web/.env.example). Use fresh test wallets only.

| Variable | Where | Needed for |
| --- | --- | --- |
| `NEXT_PUBLIC_NETWORKS` | browser | Which chains the app offers: `aevum`, `fork`, `local`, comma-separated. Default `aevum`. |
| `RELAYER_PRIVATE_KEY` | server | Turns the relayer on. A fresh test wallet with a little tQDAY; it never needs tUSD8. |
| `TRUSTED_IP_HEADER` | server | Required in production: the header your host sets with the client IP (Vercel: `x-vercel-forwarded-for`). The relayer stays off without it. |
| `DEMO_KEY_NANRET`, `DEMO_KEY_MUSA`, `DEMO_KEY_ADA` | server | Optional. Demo people anyone can play as. Throwaway test wallets with a little tUSD8. Blank hides them. |
| `RELAYER_*`, `DEMO_PER_IP_PER_MINUTE` | server | Optional. Rate limits, gas caps and minimums; defaults are in `web/.env.example`. |
| `NEXT_PUBLIC_FULLHOUSE_AEVUM`, `_FORK`, `_LOCAL` | browser | Optional. Contract address per chain. Aevum and fork default to the live deployment. |
| `NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM`, `_FORK` | browser | Optional. First block to scan for events, to load history faster. |
| `NEXT_PUBLIC_WC_PROJECT_ID` | browser | Optional. WalletConnect for mobile wallets. Browser-extension wallets work without it. |
| `NEXT_PUBLIC_REPO_URL` | browser | Optional. Where the header's GitHub link points. |
| `NEXT_PUBLIC_UMAMI_SCRIPT_URL`, `NEXT_PUBLIC_UMAMI_WEBSITE_ID` | browser | Optional. Page-view analytics. With either blank, no script loads. |

The scripts in [`examples/`](examples/) read `examples/.env` (see [`examples/.env.example`](examples/.env.example)):
`RPC_URL`, and test keys `BUYER_KEY` (organiser), `FRIEND_KEY` and `RELAYER_KEY`.

## Reproduce on a local fork

A fork is a private copy of Aevum testnet with the real tUSD8 and the live FullHouse in it. You need
[Foundry](https://getfoundry.sh), Node 22+ and pnpm, and no testnet funds.

```sh
make install                              # Solidity libs and JS packages
make build                                # compiles, then checks the bytecode is Shanghai-safe
make test                                 # unit tests, no network
make test-fork                            # 12 tests on the real tUSD8 via a fork; about 10 minutes (the fork invariant is slow)
make fork                                 # in another shell: Aevum copy at 127.0.0.1:8555, chain 440050
make deal TO=<your test wallet> AMOUNT=10 # gives that wallet 10 tUSD8 and 10 tQDAY on the fork
```

Then run the app against the fork. In `web/.env.local` set `NEXT_PUBLIC_NETWORKS=fork` and a `RELAYER_PRIVATE_KEY`
(anvil's public default keys are accepted on the fork only), run `pnpm dev`, and add the network to your wallet:
RPC `http://127.0.0.1:8555`, chain ID 440050. The live contract and its venues are already on the fork, so you can
open a booking straight away.

## Before a demo

```sh
pnpm example topup-demo      # demo people's balances, the cast commands to top them up, relayer gas
pnpm build && TRUSTED_IP_HEADER=x-forwarded-for pnpm --filter web start
```

Present from the production build: the dev server adds its own badge to the screen. In production the relayer stays
off until `TRUSTED_IP_HEADER` names your host's client-IP header (see web/.env.example); on your own machine,
`x-forwarded-for` is enough.

## Built with

Solidity 0.8.26 (Shanghai) with [Foundry](https://getfoundry.sh) and [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts);
[viem](https://viem.sh), [wagmi](https://wagmi.sh) and [RainbowKit](https://www.rainbowkit.com);
[Next.js](https://nextjs.org) and [TanStack Query](https://tanstack.com/query); the [Geist](https://vercel.com/font)
typeface; hosted on [Vercel](https://vercel.com). Versions and licences: [NOTICE.md](NOTICE.md).

## Built on the Aevum Starter Kit

This repository started from [qday-io/aevum-starter-kit](https://github.com/qday-io/aevum-starter-kit) at commit
[`e87bcff`](https://github.com/qday-io/aevum-starter-kit/tree/e87bcff10fbaffcc920df658b2fdf79b4586b277)
(MIT, © 2026 PQA Labs). The first commit in this repo is that scaffold, so everything after it is Full House's own
work. The kit's chain config, EIP-3009 helpers, chunked log reader, relayer route and Shanghai bytecode check are
reused with credit. For the kit's setup commands (`make fork`, `make deal`, `make test-fork`, …) see its
[README](https://github.com/qday-io/aevum-starter-kit/blob/e87bcff10fbaffcc920df658b2fdf79b4586b277/README.md).

## Troubleshooting

**RPC calls time out under Node, but `curl` to the same RPC works.** Your machine probably has no IPv6 route. Node
tries IPv6 and IPv4 in parallel and gives each address only 250 ms, which a slow connection to the testnet RPC can
miss (`ETIMEDOUT` and `ENETUNREACH` errors). Give it longer, on both the app and the scripts:

```sh
export NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000
pnpm dev                     # the app and its relayer
pnpm example book-live       # in another shell, with the same export
```

This happened during the live run for PROOF §3. The booking opened and then the next call timed out.
`BOOKING_ID=<id> FLOW=backstop pnpm example book-live` resumed it.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
