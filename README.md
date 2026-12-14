# Midnight Run: Catch the Tinsel Thief

> Work in progress — Zama Developer Program, Season 5 (confidential gaming). Placeholder README; the full write-up lands in a later step.

Tinsel has stolen the town star and is hiding somewhere on an 8x4 grid. The hiding place is an encrypted value
on Zama's FHEVM (Sepolia) that the game contract moves and checks without any address being granted decrypt access.

## Layout

| Path | What |
|---|---|
| `contracts/` | Hardhat project, based on the official [zama-ai/fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template) |
| `frontend/` | Vite + React + TypeScript, wagmi/viem, `@zama-fhe/relayer-sdk` |
| `shared/` | Code/constants shared by contracts scripts and the frontend |
| `docs/` | Notes (`API-NOTES.md`: verified FHEVM API names) |

## Quick start

```sh
cd contracts && npm install && npx hardhat test
cd ../frontend && npm install && npm run build
```

## Running the frontend

Three ways to play, picked by URL and env:

| Mode | How | What is real |
| --- | --- | --- |
| Local chain | `cd contracts && npx hardhat node`, then `cd frontend && VITE_NETWORK=localhost npm run dev` | The real `MidnightRun` contract on a local node, with the FHEVM mock coprocessor (no real encryption). Use "Create guest", then "Local faucet". |
| Demo | `npm run dev`, then open `/?demo=1` | Nothing: the same rules in browser memory, with no chain and no FHE. |
| Sepolia (default) | `cd frontend && npm run dev`; connect MetaMask on Sepolia or create and fund a guest wallet | Real FHEVM on Sepolia through the Zama relayer. Contract `0xE551396c3Af3051bBe59438d408e04E9f8534312` (override it with `VITE_MIDNIGHT_RUN_ADDRESS`). Measured runs are in `docs/sepolia-run.md`. |

After recompiling the contracts, run `npm run sync-abi` to copy the ABI. To regenerate `docs/screens/`, run `node scripts/screens.mjs` against a running dev server; add `--demo` for demo mode, or `--sepolia` to play on Sepolia as PLAYER1. That mode is test-only: the key is read from `../private/.env` by the Node process and signs there, never in the page. The script uses the system Chrome.

## License

MIT (see `LICENSE`). `contracts/` is derived from the Zama FHEVM Hardhat template; its original
BSD-3-Clause-Clear licence is kept at `contracts/LICENSE`.
