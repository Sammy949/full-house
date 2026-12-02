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

## 1. Confirmed booking

_To come (Day 3)._

## 2. Expired booking, everyone refunded

_To come._

## 3. Backstop + IOU settled

_To come._
