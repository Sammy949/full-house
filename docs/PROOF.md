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

## 1. Confirmed booking

_To come._

## 2. Expired booking, everyone refunded

_To come._

## 3. Backstop + IOU settled

_To come._
