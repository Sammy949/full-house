# Proof of activity on Aevum testnet (chain 44005)

Every hash below is a real transaction on QDay Aevum testnet. Open it on the [explorer](https://explorer-test.qday.info).

## 0. Platform probe: gasless EIP-3009 payment from a wallet with zero tQDAY (2026-12-02)

Before writing FullHouse, we checked the mechanism it depends on: a payer with tUSD8 and **no gas token** signs a
`ReceiveWithAuthorization`, and a relayer submits it. The probe contract is the starter kit's `Checkout`
(deployed unchanged, used only for this check).

| | |
|---|---|
| Probe contract (`Checkout`) | [`0x85e9Ff57B680C7389e58cee2533F0D67A5a741B2`](https://explorer-test.qday.info/address/0x85e9Ff57B680C7389e58cee2533F0D67A5a741B2) |
| Payment tx | [`0x32f9e4723de7cddf5b3e115ac0bcdf4b321cc8a76d11b70b5950a0c9cd53e0a5`](https://explorer-test.qday.info/tx/0x32f9e4723de7cddf5b3e115ac0bcdf4b321cc8a76d11b70b5950a0c9cd53e0a5) (block 4645127) |
| Payer | `0xfaA2597D906f3D2D1785b6d0797fF75a7b5AA206`: 0 tQDAY before and after, nonce still 0 (it has never sent a transaction) |
| Relayer (sent the tx, paid gas) | `0x25D86093F62573a2fCd74C66a599F89d084741D5` |
| Token movements in that tx | payer → Checkout 0.5 tUSD8, Checkout → merchant 0.5 tUSD8 |

## Deployment (2026-12-02)

FullHouse is immutable: no owner, no admin, no upgrade path. The address below is the only deployment, and every
section that follows uses it.

| | |
|---|---|
| FullHouse | [`0xd06bcC42EC9Ce7BD5aedebD4C6d9D870713458e4`](https://explorer-test.qday.info/address/0xd06bcC42EC9Ce7BD5aedebD4C6d9D870713458e4) |
| Source | commit `0e4cb61`, `contracts/src/FullHouse.sol`, solc 0.8.26, `evm_version = "shanghai"` |
| Deploy tx | [`0x255949f7f167ce901455b3fbb4fc77dfa015391f297618dc180158b726b881ce`](https://explorer-test.qday.info/tx/0x255949f7f167ce901455b3fbb4fc77dfa015391f297618dc180158b726b881ce) (block 4711232) |
| Token | tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` |
| Venue 1 | "The Corner Table": 15 min hold, backstop allowed ([tx](https://explorer-test.qday.info/tx/0xa7606ad622cc76d87b954a7dde1ef6bbf18860355106f0dc6150426b1e5cd1c7)) |
| Venue 2 | "Last-Minute Escape Room": 2 min hold, no backstop ([tx](https://explorer-test.qday.info/tx/0x5ed428751569dd3f3d449e8408211132beec23e3bef8746ff28d36d5507f18db)) |
| Venue payout (both) | `0xfA87b19664A9D1F7FC4F296190522BF4BD79AE6f` (the demo deployer wallet) |

Checked after deploy: the on-chain runtime bytecode (15,286 bytes) matches a local build byte for byte, apart from
the 480 bytes of immutables (token address and the EIP-712 domain cache), which are filled in at deploy time. That
includes the trailing metadata hash, so the deployment comes from this exact source and compiler settings.
`token()` returns tUSD8, and `getVenue(1)` and `getVenue(2)` return the terms above. Explorer source verification
does not work on this testnet yet, so the source link is the commit, not a verified-source badge.

## 1. Confirmed booking, through the relayer (2026-12-03)

The organiser opens a 2-seat booking at venue 1 and pays their seat; a friend pays the second seat, and the venue
is paid in that same transaction. Both payers signed EIP-3009 messages only. Every transaction was sent by the
relayer (`POST /api/relay`, `0x25D8…41D5`); the organiser and the friend have 0 tQDAY and nonce 0 before and after.
Run with `pnpm example book-live`.

| | |
|---|---|
| Booking | #1, venue 1 "The Corner Table", 2 seats × 0.1 tUSD8, final status Confirmed |
| Open + organiser's seat | [`0xf23818540b1d88bcf6a8f57479b10cee60a0d039d29933aee7797edcfa81ba35`](https://explorer-test.qday.info/tx/0xf23818540b1d88bcf6a8f57479b10cee60a0d039d29933aee7797edcfa81ba35) (block 4796338) |
| Friend's seat + venue paid | [`0x5099880dd45d691f3366444a212573469d016e348d9ac3db91060851d36c7c9e`](https://explorer-test.qday.info/tx/0x5099880dd45d691f3366444a212573469d016e348d9ac3db91060851d36c7c9e) (block 4796348) |
| Organiser | `0xfaA2597D906f3D2D1785b6d0797fF75a7b5AA206` |
| Friend | `0xeB839c727464a86603aF2BD1b97b1E94Ab08164e` |
| Token movements | open: organiser → FullHouse 0.1. Last seat: friend → FullHouse 0.1, then FullHouse → venue payout 0.2 |

The friend's tUSD8 came from the organiser's wallet, also gaslessly: an EIP-3009 `transferWithAuthorization`
the relayer key submitted
([`0xd80aff67…60fa`](https://explorer-test.qday.info/tx/0xd80aff677958684e68c410532365b18c31875a3262c7416c1770f813af4160fa)).

## 2. Expired booking, everyone refunded (2026-12-03)

A 3-seat booking at venue 2 (2-minute hold). Two seats are paid, the third never is. After the deadline the
relayer calls `expire` (anyone may), and both payers are refunded in that transaction. Run with
`FLOW=expire pnpm example book-live`.

| | |
|---|---|
| Booking | #2, venue 2 "Last-Minute Escape Room", 3 seats × 0.1 tUSD8, final status Expired |
| Open + organiser's seat | [`0x8fd421e8e2d0bddbbf52a56472a38dcf1cae71fb8b2a8a7999ea879aeb367740`](https://explorer-test.qday.info/tx/0x8fd421e8e2d0bddbbf52a56472a38dcf1cae71fb8b2a8a7999ea879aeb367740) (block 4796390) |
| Friend's seat | [`0xd147e8124ae1793eb405a25fb03279ce95be83ef885ca69685f99d5cc0a1d779`](https://explorer-test.qday.info/tx/0xd147e8124ae1793eb405a25fb03279ce95be83ef885ca69685f99d5cc0a1d779) (block 4796398) |
| Expire + refunds | [`0x8e9917adc7ef4019ff48150a1db5210aeef024548eeafde2038c4e226f6897c2`](https://explorer-test.qday.info/tx/0x8e9917adc7ef4019ff48150a1db5210aeef024548eeafde2038c4e226f6897c2) (block 4796521) |
| Token movements in the expire tx | FullHouse → organiser 0.1, FullHouse → friend 0.1. FullHouse holds 0 tUSD8 afterwards |

## 3. Backstop + IOU settled (2026-12-04)

A 2-seat booking at venue 1 (backstop allowed). The friend doesn't pay, so the organiser covers the missing seat:
the booking confirms and the venue is paid in that transaction. The organiser then tags the friend with a 0.1
tUSD8 IOU (an EIP-712 signed action), and the friend settles it straight to the organiser. All four transactions
were sent by the relayer (`0x25D8…41D5`); the organiser and the friend still have 0 tQDAY and nonce 0. Run with
`FLOW=backstop pnpm example book-live`; the run was resumed with `BOOKING_ID=3` after an RPC timeout that struck
after the open.

| | |
|---|---|
| Booking | #3, venue 1 "The Corner Table", 2 seats × 0.1 tUSD8, final status Confirmed |
| Open + organiser's seat | [`0xcd2a4e2d1426633f82b40ccc5fa40f4bb67cdd22e8e2a99c40766dd73010a8e3`](https://explorer-test.qday.info/tx/0xcd2a4e2d1426633f82b40ccc5fa40f4bb67cdd22e8e2a99c40766dd73010a8e3) (block 4892009) |
| Organiser covers + venue paid | [`0x4f713676a3b31e81520622271c445b70fc9e0e729e61ff6b17225e46dc7e9ab3`](https://explorer-test.qday.info/tx/0x4f713676a3b31e81520622271c445b70fc9e0e729e61ff6b17225e46dc7e9ab3) (block 4892124) |
| Tag friend (IOU, 1 seat) | [`0x4f641d65d0c269060e00990dbf563497be966eb3d3b36a0520484ab1e2b6f34e`](https://explorer-test.qday.info/tx/0x4f641d65d0c269060e00990dbf563497be966eb3d3b36a0520484ab1e2b6f34e) (block 4892141) |
| Friend settles IOU | [`0xb6b6cc3280f5bba8327b3db83ce9ceb1be5b6795d4293a300ebe287e29fe6149`](https://explorer-test.qday.info/tx/0xb6b6cc3280f5bba8327b3db83ce9ceb1be5b6795d4293a300ebe287e29fe6149) (block 4892153) |
| Token movements | open: organiser → FullHouse 0.1. Cover: organiser → FullHouse 0.1, then FullHouse → venue payout 0.2. Tag: none. Settle: friend → FullHouse 0.1, then FullHouse → organiser 0.1. `iou(3, friend)` is 0 afterwards |

Net: the venue got 0.2, the organiser and the friend each paid 0.1, the same outcome as §1 even though the friend
paid late.
