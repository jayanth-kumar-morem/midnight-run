# S4 report: Sepolia deploy and full games

## Contract

- **MidnightRun on Sepolia:** [`0xE551396c3Af3051bBe59438d408e04E9f8534312`](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312)
- **Creation tx:** [`0x8816556032e7fd1957253d4a4975698c26ef8306cb807c17a90bdb99dd4fee3a`](https://sepolia.etherscan.io/tx/0x8816556032e7fd1957253d4a4975698c26ef8306cb807c17a90bdb99dd4fee3a), block 12336034, from DEPLOYER `0x4FA5…CcbAc`. 23,000,098 gas at 0.001250273 gwei (0.0000288 ETH).
- **Reused, not redeployed.** It was deployed earlier today by `spike-sepolia.ts` (ethers `deploy()`, not hardhat-deploy). `scripts/sepolia-status.ts` shows its runtime code is byte-for-byte the current artifact, metadata included. The contract was not changed in S4.
- **Etherscan source verification: skipped.** There is no Etherscan API key in `../private/.env` or in hardhat vars, and no account was created.
- **Frontend:** `frontend/src/config.ts` now points at this address. `VITE_MIDNIGHT_RUN_ADDRESS` still overrides it.

## Balances (never printing keys)

| wallet | before S4 | after S4 |
|---|---|---|
| DEPLOYER `0x4FA5…CcbAc` | 0.025969 ETH (≥ 0.005, so not NEEDS_FUNDING) | 0.025965 ETH |
| PLAYER1 `0x00BA…37B2` | 0.012 ETH | 0.011877 ETH (**0.000123 ETH for 11 games**) |
| PLAYER2 `0x21f9…799F` | 0.012 ETH | 0.012 ETH (not used) |

Gas price was 0.00086–0.00141 gwei.

## Script runs on Sepolia (details and every tx hash: `docs/sepolia-run.md`)

- **`spike-sepolia.ts`, game 2 (DEPLOYER):**
  - startSolo [`0x72d7c2e7…`](https://sepolia.etherscan.io/tx/0x72d7c2e787cf408cc8dcab6941f5759495b231addeb59713847b51b43f86a9c4), then 2 `moveWardens`.
  - The relayer public decrypt of the caught bit took 5,968 ms after the receipt.
  - `isCaughtProofValid` (the real KMS proof, checked onchain): valid; a forged cleartext reverted.
- **`e2e-sepolia.ts`, game 4 (PLAYER1):** a full solo round.
  - startSolo [`0x05d82fa3…`](https://sepolia.etherscan.io/tx/0x05d82fa3a8ddeecfd640d57869e19b77184e0856fd41130528320a28ccf68f0e), then 10 turns.
  - Surfacings on turns 3/6/9 were decrypted: cells 16, 24, 24.
  - Outcome **Escaped**. `resolve` [`0x8f7a5075…`](https://sepolia.etherscan.io/tx/0x8f7a5075f55e649125dd7bc21e29a5739e6817304b371b44f7932b372baa8e67) passed `FHE.checkSignatures` onchain.
  - The 11-handle trail `[17,16,24,16,24,25,24,24,24,24,24]` was decrypted in one call (5.4 s), and **all 7 replay checks passed**.
- **`e2e-sepolia.ts`, game 3 (PLAYER1):** caught (the trail shows the catch on turn 4).
  - The first `resolve` failed; see Issues.
  - It was resolved by a resumed run: [`0x29f0f119…`](https://sepolia.etherscan.io/tx/0x29f0f11924564e213fda2fcbae7d80a12f1271989c552ad6c5dc70c085eb2913). Trail `[21,29,29,29,29,29]`, 7/7 checks.
- **Measured:**
  - caught-bit decrypt: 3.7–7.3 s after the receipt (16 measurements)
  - surfaced position: 8.8–9.9 s
  - trail: 5.4–7.6 s
  - `moveWardens` confirmation: 5–14 s
- **Gas on Sepolia:**
  - startSolo: 1,179,507
  - moveWardens: 1.45–1.46M (1.57–1.58M on surfacing turns)
  - resolve: 0.90–1.03M for 5–7 trail handles, 1.41M for 11
  - This is far above the local hardhat mock (moveWardens 0.79M, deploy 3.27M). We report it as measured and did not investigate why.

## Full games through the UI (Playwright + Chrome against `npm run dev`, Sepolia config)

- **Test-only signer:**
  - `frontend/scripts/screens.mjs --sepolia` installs a `window.ethereum` in the page that forwards each request to the Node process.
  - That process reads PLAYER1's key from `../private/.env` and signs there.
  - The page and the app bundle never contain the key. Only the script's code is committed, never a key.
- **Games through the UI:** six reached the end screen after a successful `resolve` tx.
  - Games 6, 8, 9 and 12 were **Caught**; games 10 and 13 were **Escaped**.
  - The end screens inspected (games 6, 8, 12) showed "✔ Verified onchain" and 7/7 browser replay checks. The script did not assert the checks for 9, 10 and 13.
- **Screenshots** in `docs/screens/sepolia-*.png`, from the final run:
  - **Game 12** (caught on turn 4, 116 s from `startSolo` sent to `resolve` sent): `01-title`, `02-how-it-works`, `03-wallet-injected`, `05-surfacing`, `06-caught`, `07-replay`, `08-under-the-hood`, `08b-under-the-hood-txs` (Etherscan tx links).
  - **Game 13** (escaped after 10 turns, 193 s): `04-board-midgame`, `04b-board-mobile`.
  - The game 12 `resolve` tx is [`0x1d352fbe…`](https://sepolia.etherscan.io/tx/0x1d352fbe7c081ce56e9225f778cc61b104af3f0411a983ea9207f6d1b6695d84).
- **Unfinished games:**
  - Game 7 stopped at turn 3 and game 11 at turn 1. Both were UI runs broken by the network issues below; both are still Active onchain.
  - Games 1 and 2 (spike runs) are also still Active.
  - This is harmless on testnet.

## Issues found on the real network, and fixes

1. **The FHEVM plugin was not initialised on Sepolia** in `spike-sepolia.ts` and `e2e-sepolia.ts`; they called `initializeCLIApi()` only on localhost.
   - Both scripts now always call it.
   - `MIN_BALANCE` is now 0.005 ETH in both.
2. **Stale reads, and `resolve` reverting with `KMSInvalidSigner()`** (games 3 and 5).
   - **What happened:** a `caughtHandle()` view read right after a receipt returned the previous turn's handle, so the turn-4 catch in game 3 was reported a turn late. Then `resolve` reverted during gas estimation, although the same proof passed seconds later (`isCaughtProofValid` valid, `resolve.staticCall` OK; `scripts/diag-resolve.ts`).
   - **Most likely cause:** the public RPC load-balances to a backend that is a block behind. ecrecover over the old handle gives a non-signer. We can't prove this from outside.
   - **Script fixes:** the scripts take handles from the tx's own `CatchCheck` event. `e2e` checks the proof with a view, retries `resolve` up to 4 times with a fresh proof, and can resume a game from events (`E2E_GAME_ID`).
   - **Frontend fixes:** every read, simulation, gas estimate and log query is pinned to a block no older than the latest receipt. An explicit gas limit is passed, so the wallet does not re-estimate on stale state. `resolve` is retried with a fresh proof.
   - After the fixes, every UI `resolve` succeeded on the first try (games 6, 8, 9, 10, 12, 13).
3. **A relayer request that never answered** (game 7): each decrypt attempt in the app is now capped at 30 s and retried.
4. **RPC timeout** ("The request took too long to respond", game 11): the app's RPC transport now uses a 30 s timeout and 5 retries. The final UI run had no errors.
5. **Screenshot script bugs:**
   - The end screen's "Play again" matched the move-button selector, so the script hung after escaped games. It now polls DOM state, with the move button scoped to the game screen.
   - There is a watchdog, and every UI state change is logged.
   - The drawer's tx list now starts with `startSolo`.

## Checks

| check | result |
|---|---|
| `contracts: npx hardhat test` | 36 passing |
| `contracts: eslint scripts/`, `prettier --check scripts/`, `tsc --noEmit` | clean |
| `frontend: npm run lint` | exit 0, 0 warnings |
| `frontend: npm run build` | exit 0 (chunk-size warnings only) |
| local-chain UI regression after the frontend changes | full flow passed (`/tmp` output, committed screenshots unchanged) |
| escape path in the screenshot script | demo run with `SCREENS_STRATEGY=hold` reached the escaped end screen |
| private-key scan (values compared, never printed) | 0 hits in 111 repo files and `frontend/dist` |
| processes | every hardhat node, Vite server and Playwright Chrome I started is stopped; ports 5173, 5174 and 8545 are free |

## New and changed files

- **`contracts/scripts/`**
  - `spike-sepolia.ts` and `e2e-sepolia.ts`: fixed as above.
  - New `sepolia-status.ts` (balances, bytecode match, game list), `diag-resolve.ts` (read-only resolve diagnosis), `tx-receipts.ts`, `find-deploy-tx.ts`.
- **`frontend/src/`**
  - `config.ts`: points at the Sepolia address.
  - `game/chainBackend.ts`: fresh reads, pinned gas, decrypt timeout.
  - `game/useWardensGame.ts`: resolve retry, start tx.
  - `wallet/chains.ts`: `rpcTransport`.
  - `EndScreen.tsx`: badge wording.
  - Wiring in `App.tsx` and `WardensScreen.tsx`.
- **`frontend/scripts/screens.mjs`:** `--sepolia` test signer, DOM polling, `SCREENS_OUT`, `SCREENS_MAX_GAMES`, `SCREENS_STRATEGY`.
- **`docs/sepolia-run.md`:** rewritten with an S4 summary and every tx. **`docs/screens/sepolia-*.png`:** new. **`README.md`:** Sepolia is now the default mode.

Committed locally only. No GitHub repo, push or public deploy.

S4_DONE
