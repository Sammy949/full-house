# Third-party notices

## Aevum Starter Kit

Full House is built on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (commit `e87bcff`),
MIT licensed, © 2026 PQA Labs. Its copyright notice is kept in [LICENSE](LICENSE). Code taken from the kit:
`packages/aevum/`, `tools/check-shanghai.mjs`, the `Makefile`, `contracts/` scaffolding (foundry config, deploy
script, `Checkout.sol` and its tests, `MockUSD8.sol`), `examples/` and the `web/` app shell, including the relayer
route. The first commit lists the small edits made to the kit; every later change is in the history.

## Dependencies inherited from the kit

Aevum Starter Kit is MIT licensed (see [LICENSE](LICENSE)). It builds on the open-source projects below.
None of their code is copied into this repository: the Solidity libraries are git submodules that keep
their own LICENSE files, and the JavaScript packages are installed from npm.

## Solidity libraries (`contracts/lib`, git submodules)

| Project | Version | License | Source |
|---|---|---|---|
| forge-std | v1.9.6 | MIT or Apache-2.0 | https://github.com/foundry-rs/forge-std |
| OpenZeppelin Contracts | v5.1.0 | MIT | https://github.com/OpenZeppelin/openzeppelin-contracts |

## JavaScript packages (direct dependencies)

| Package | Version | License | Used in |
|---|---|---|---|
| next | 16.4.6 | MIT | web |
| react, react-dom | 19.2.0 | MIT | web |
| @rainbow-me/rainbowkit | 2.2.11 | MIT | web |
| wagmi | 2.19.5 | MIT | web |
| @tanstack/react-query | 5.90.2 | MIT | web |
| viem | 2.57.12 | MIT | web, examples, packages/aevum |
| tsx | 4.23.15 | MIT | examples (dev) |
| typescript | 5.9.3 | Apache-2.0 | all (dev) |

## ASCII art

The home screen's background animation is the "plasma" piece from [ascii.rest](https://ascii.rest)
([bas3line/ascii](https://github.com/bas3line/ascii)) 0.4.0, MIT licensed, © 2026 bas3line. It is copied unchanged
into `web/src/lib/art/plasma.js`.

## Fonts

| Font | License | Source |
|---|---|---|
| Geist, Geist Mono (loaded with `next/font/google`) | SIL Open Font License 1.1 | https://github.com/vercel/geist-font |

Their own dependencies carry their own licenses. To list them all, run `pnpm licenses list` in the repo root.
