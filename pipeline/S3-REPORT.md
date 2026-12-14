# S3 report: frontend

## What was built (`frontend/`)

- **Screens**
  - **Title**: Tinsel story; Play solo, PvP and demo buttons; wallet panel.
    - "How the secret is kept" panel: the one-sentence insight, an ACL table, and how resolve is settled.
    - Faucet note (Google Cloud and Alchemy faucets; "Testnet only. No real money, no prizes.").
  - **Solo board**
    - 8x4 SVG town; 3 Lantern Wardens (click a pawn, then an adjacent cell); fog of war.
    - "Last seen N turns ago" ghost; surfacing flash on turns 3/6/9; turn track 1–10 with the surfacing turns marked.
    - Status chips: tx pending, net check decrypting, clear, CAUGHT, proving onchain, error.
    - "Ask the Lantern Keeper": a planner that uses public clues only. It plays `beliefGreedyStrategy` from `shared/sim.ts`.
    - Optional footprints heat map.
  - **End screen**
    - Decrypts the trail and replays it with an animation.
    - Runs the 7 checks of `shared/replay.ts` in the browser.
    - The "Verified onchain" badge shows only when `resolve()` succeeded and returned a tx. Demo mode shows a "nothing was verified onchain" badge instead.
  - **Under-the-hood drawer**: every handle with its ACL, plus every tx with gas and an Etherscan link on Sepolia.
  - **PvP**
    - Lobby: create a game as Tinsel, or join as the Wardens by game id.
    - **Fugitive view**: the position is user-decrypted (EIP-712), with an "Only you can see this" tag, an N/W/Stay/E/S pad with blocked-move hints, a 180 s timeout countdown and auto-resolve.
    - **Wardens view**: the solo board in PvP mode, polling while Tinsel moves.
- **Config** (`frontend/src/config.ts`)
  - One file for network, chain, RPC, explorer and contract address.
  - `VITE_NETWORK` selects `sepolia` (default) or `localhost`.
  - `VITE_MIDNIGHT_RUN_ADDRESS` overrides the address. The Sepolia address is a `null` placeholder marked `PLACEHOLDER` until the deploy happens; while it is null, the title screen says so and offers the demo.
- **ABI**: `npm run sync-abi` (`frontend/scripts/sync-abi.mjs`) copies it from `contracts/artifacts` into `src/abi/midnightRun.ts`. It is not hand-written.
- **Wallets**
  - Injected wallet (MetaMask) through wagmi, with switch-to-chain.
  - Optional guest burner wallet: the key is made in the browser with `generatePrivateKey()` and stored in localStorage (`midnight-run.guest-wallet.v1`).
  - The user funds it from their own wallet ("Fund 0.02 ETH"); on localhost only, "Local faucet" uses `hardhat_setBalance`. "Forget" asks for confirmation.
  - The frontend contains no keys of ours.
- **Backends** (one `GameBackend` interface)
  - `ChainBackend`: viem plus the relayer SDK on Sepolia, or `@fhevm/mock-utils` on a local hardhat node.
  - `DemoBackend`: in memory, no chain, no FHE. It is the UI test mode.
- **Fixes made this step** (found by the screenshot runs)
  - Vite aliases `@zama-fhe/relayer-sdk/node` to `/web`. `MockFhevmInstance` imports `KmsEIP712`/`TKMSPkeKeypair` from the Node build, which loads `node-tfhe` and fails in a browser; the web build exports the same names.
  - `initSDK()` is now called before the mock is created.
  - The demo PvP bot address failed viem's checksum check.
  - The PvP fugitive chip said "Tinsel is moving…" while waiting for the Wardens.
  - The ghost label overlapped pawn numbers and was clipped at the board edge.
  - The background ended at the viewport height on full-page captures.
  - Demo mode said "Proving it onchain".
  - Removed the lint warnings (setState in effects, `Date.now` during render, missing hook deps).

## Verification (all run locally, 2026-12-14)

| Check | Result |
| --- | --- |
| `frontend: npm run lint` (oxlint) | exit 0, 0 warnings, 0 errors |
| `frontend: npm run build` (tsc -b + vite) | exit 0. Only warnings: chunks over 500 kB (main 669 kB, relayer web 519 kB, tfhe wasm 4.7 MB) and Node modules externalised by mock-utils |
| `contracts: npx hardhat test` | 36 passing |
| Private-key scan | Each `*KEY*` value in `../private/.env`, compared without printing, against 97 repo files plus `frontend/dist`: 0 hits |
| Leftover processes | The hardhat node (8545), both Vite servers (5173) and Playwright Chrome are stopped. Both ports were checked free. |

## Screenshots (`docs/screens/`, made by `frontend/scripts/screens.mjs`, Playwright with the system Chrome)

### Set 1: local chain (no prefix). The contract is real; the encryption is mocked.

A temporary `npx hardhat node` (hardhat-deploy put `MidnightRun` at `0x5FbDB…0aa3`) and `VITE_NETWORK=localhost` Vite. One continuous game, driven by "Ask the Lantern Keeper" then "Move Wardens".

| File | Screen |
| --- | --- |
| `01-title.png` | Title, full page |
| `02-how-it-works.png` | Insight and ACL table |
| `03-wallet-guest.png` | Guest wallet funded by Local faucet (10 ETH, local only) |
| `04-board-midgame.png` | Turn 5 with a suggested sweep (ghost originals plus targets) |
| `04b-board-mobile.png` | Same board at 390x844 |
| `05-surfacing.png` | Turn 3 surfacing flash, "seen just now" |
| `06-caught.png` | CAUGHT banner and chip |
| `07-replay.png` | End screen: trail replay, 7/7 checks green, "Verified onchain … (local FHEVM mock)" badge |
| `08-under-the-hood.png` | Drawer with the real handles and ACL notes |

What is **real** in set 1:
- The `MidnightRun` contract bytecode, and every transaction sent by the in-browser guest wallet: startSolo, moveWardens, resolve.
- The `WardensMoved`/`Surfaced` event logs and the handles.
- `resolve()` running `FHE.checkSignatures` on the proof.
- The trail reveal and the 7 replay checks on the decrypted trail.

What is **mocked** in set 1:
- The FHE coprocessor and KMS are the `@fhevm/hardhat-plugin` mock. Ciphertexts are not really encrypted, and decryption proofs are signed by the mock KMS (the hardhat node's `fhevm_relayer_*` RPC methods).
- The chain is a local hardhat node, not Sepolia.
- The 10 ETH comes from `hardhat_setBalance`.

### Set 2: demo mode (`demo-` prefix). Nothing is onchain.

`?demo=1&seed=7&fast=1`; the same 9 screens, plus `demo-09-pvp-fugitive.png`.
- The demo backend re-implements the rules in plain TypeScript (it uses `botSample` from `shared/sim.ts`). It has no chain, no encryption and no proofs.
- Handles and tx hashes are random placeholders.
- The UI labels this everywhere: a top banner, the "Demo mode: nothing was verified onchain" badge, and a demo note on the private-position tag.
- The PvP fugitive screenshot exists only in demo mode. Its Wardens are a belief-greedy bot.

## Not tested (be explicit)

- **Sepolia: NEEDS_FUNDING, as in S1 and S2.**
  - The deployer and player wallets still have 0 Sepolia ETH, so nothing is deployed.
  - The Sepolia path is untested end to end: the relayer SDK `createInstance(SepoliaConfig)`, real public and user decrypt, and Etherscan links.
  - S1 checked `publicDecrypt` against the testnet relayer, read-only.
- **MetaMask**: the injected connect and the "Fund 0.02 ETH" guest top-up were not exercised; Playwright has no wallet extension. The screenshots use the guest wallet only.
- **PvP on a real chain** (two wallets, `moveFugitive` with an encrypted input, user decrypt, timeoutStep): built in the UI, but run only in demo mode. The contract side has mock tests from S2.
- **Wardens-side PvP view**: implemented, but has no screenshot.
- **Screenshot script**: one earlier run stalled with no output after a game (cause not found). The script now has a watchdog that saves `/tmp/midnight-run-screens-failure.png` and exits non-zero. Every other run finished in under 25 s.
- **Threads**: the browser logs "does not support threads" because the dev server sends no COOP/COEP headers. The single-threaded wasm works, as seen in the local-chain run.

## Repo hygiene

- Committed locally only. No GitHub repo, push, remote or deploy.
- The frontend holds no keys: no `../private` values, no hardhat test keys. The guest key is generated in the user's browser.
- `frontend/dist` and `node_modules` are gitignored.

S3_DONE
