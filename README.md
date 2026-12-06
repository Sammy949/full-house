# Full House

**Everyone pays their share. The venue gets paid when it's a full house.**

A group booking on QDay Aevum testnet: each friend pays their own seat from their phone (no gas token needed), the
contract holds every share in escrow, and the venue is paid the full amount in the same transaction as the last
seat. If the venue's hold window runs out first, everyone is refunded.

Entry for the QDay Aevum Builder Challenge #1. On-chain evidence: [docs/PROOF.md](docs/PROOF.md).

## Try it

Open the app, then pick who you are with **Switch** (on a phone) or **View as** (on a desktop):

- **Demo people (Nanret, Musa, Ada).** Test wallets whose keys this app's server holds, so you can try every role
  without a wallet. Open a booking as Nanret, pay seats as Musa and Ada, and watch the Full house stamp land when
  the last seat is in. They hold a little test tUSD8 and are rate-limited.
- **Your own wallet.** Connect MetaMask (or any browser wallet) on QDay Aevum testnet. You sign every payment
  yourself and never need the gas token: Full House's relayer sends the transaction. You need test tUSD8 from the
  [QDay faucet](https://faucet.qday.info/en).

Everything runs on testnet with the tUSD8 test token. Nothing here is real money.

**What a venue sees: `/venue/3`.** Sixth Row Cinema's page lists its
bookings and each payout with the transaction that paid it, plus a "Book as a group" link
(`/new?venue=3`) and a copyable button for the venue's own site. Any venue registered on the contract gets the same
page and link.

## Business model

Venues pay Full House a fee on bookings. The contract live on testnet takes no fee: adding one means a new
deployment, which we chose not to do during the challenge.

## Next: embedded wallets

Today a friend needs a browser wallet, or uses a demo person. The next step is an embedded wallet, so a friend can
pay their seat from the shared link with only an email or passkey. Not built yet.

## Run it locally

```sh
pnpm install
cp web/.env.example web/.env.local   # then fill in the relayer key, and demo keys if you want demo people
pnpm dev                             # http://localhost:3000
```

Each variable is explained in [web/.env.example](web/.env.example). Use fresh test wallets only.

## Before a demo

```sh
pnpm example topup-demo      # demo people's balances, the cast commands to top them up, relayer gas
pnpm build && pnpm --filter web start
```

Record from the production build: the dev server adds its own badge to the screen. In production the relayer stays
off until `TRUSTED_IP_HEADER` names your host's client-IP header (see web/.env.example). For a recording on
your own machine, `TRUSTED_IP_HEADER=x-forwarded-for pnpm --filter web start` is enough. Its rate limits are kept in
memory per server process, so on a serverless host each instance counts on its own. That is fine for a testnet demo
with small, refillable balances; a real deployment would keep them in a shared store.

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
