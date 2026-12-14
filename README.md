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

## License

MIT (see `LICENSE`). `contracts/` is derived from the Zama FHEVM Hardhat template; its original
BSD-3-Clause-Clear licence is kept at `contracts/LICENSE`.
