# Full House

**Everyone pays their share. The venue gets paid when it's a full house.**

A group booking on QDay Aevum testnet: each friend pays their own seat from their phone (no gas token needed), the
contract holds every share in escrow, and the venue is paid the full amount in the same transaction as the last
seat. If the venue's hold window runs out first, everyone is refunded.

Entry for the QDay Aevum Builder Challenge #1. Work in progress: the full README lands before submission.

- On-chain evidence so far: [docs/PROOF.md](docs/PROOF.md)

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
