# Architecture

```
 Browser (React, Vite)                                         Sepolia
 ┌───────────────────────────────┐   txs / eth_call   ┌──────────────────────────────────────┐
 │ screens  ─ useWardensGame     │ ─────────────────▶ │ MidnightRun.sol  (+ GridMasks)       │
 │          ─ FugitiveScreen     │   (viem / wagmi)   │   │ FHE.* calls                      │
 │ GameBackend ─ ChainBackend ───┼──────────────────▶ │   ▼                                  │
 │             ─ DemoBackend     │                    │ FHEVM host contracts (ACL, executor, │
 │ shared/replay.ts (end screen) │                    │ KMSVerifier) ─▶ Zama coprocessor     │
 └──────────────┬────────────────┘                    └──────────────────────────────────────┘
                │ @zama-fhe/relayer-sdk: encrypted inputs, publicDecrypt, userDecrypt (EIP-712)
                ▼
        Zama relayer (testnet) ─▶ threshold KMS (signs every decryption)
```

## Contract: `contracts/contracts/MidnightRun.sol`

**Board encoding.** The board has 8 columns and 4 rows. Cell `i = row * 8 + col`. Tinsel's position is a one-hot
`euint32` (bit `i` set). Every board operation is a shift or an AND with a plaintext mask (`GridMasks.sol`). This keeps
the FHE work small and fixed:

- neighbour candidates are `shr(pos & NOT_ROW0, 8)` (N), `shl(pos & NOT_COL7, 1)` (E), and so on. A step off the grid
  gives 0;
- the capture check is `caught |= (pos & pawnMask(wardens)) != 0`;
- "safe" for the bot means `candidate & ~dangerMask(wardens) != 0`, where the danger mask covers the Warden cells and
  their neighbours.

**Storage per game:** mode, status, phase, turn, maxTurns (10), the Wardens' address, the fugitive's address (0 in
solo), lastActionAt, three plaintext Warden cells, `pos` (`euint32`), `caught` (`ebool`, accumulated), and `trail`
(`euint32[]`: the spawn, then the position after every step of Tinsel's).

**Lifecycle.**

```
solo:  startSolo ─▶ moveWardens (capture check + Tinsel's bot step, same tx) × up to 10 ─▶ resolve
pvp:   createPvP ─▶ [ moveWardens ─▶ moveFugitive | timeoutStep ] × up to 10 ─▶ resolve
```

- `moveWardens` checks each Warden's move in plaintext (stay or one orthogonal step, no overlaps), then ORs the
  capture into `caught` and makes `caught` publicly decryptable. In solo it then runs `_botStep`. In PvP it hands the
  turn to the fugitive.
- `moveFugitive(dir, proof)` (PvP) reads an encrypted direction. For each of the four candidates it computes
  `legal = on-grid and not onto a Warden` on the ciphertext and selects `cand[k]` when `dir == k && legal`.
  Otherwise Tinsel stays. Every path runs the same ops, emits the same events and costs the same gas.
- `timeoutStep` (PvP, anyone, after 180 s): the same `_botStep` as solo.
- `_commitStep` freezes Tinsel once `caught` is true (`select(caught, pos, next)`). It grants ACL on the new handle
  (`allowThis`, plus `allow(fugitive)` in PvP) and appends the handle to `trail`. On turns 3, 6 and 9 it makes the
  handle publicly decryptable and emits `Surfaced`.
- `resolve(cleartext, proof)` takes `[caughtHandle]` **from storage** and calls `FHE.checkSignatures`. A caught bit
  sets Caught. Not caught on turn ≥ 10 sets Escaped. Anything else reverts with `NotOver`. On end it makes every trail
  handle publicly decryptable and emits `TrailRevealed`. Anyone may call it; status leaves Active only once.
- Views: `getGame`, `posHandle`, `caughtHandle`, `trailHandles`, `isCaughtProofValid` (a preflight for `resolve`),
  `isSurfaceTurn`, `startPawns`.

**What is never public:** a position outside the three surfacings (until resolve), a PvP direction, whether a PvP
move was a no-op, the random bytes. Errors and events depend on plaintext state only.

**Test harness.** `contracts/test/MidnightRunHarness.sol` places Tinsel on chosen cells with a trivially encrypted
value. It is for deterministic mock tests only and is never deployed.

## Frontend: `frontend/`

- **`src/game/types.ts`, `GameBackend`:** one interface for the contract plus the decryption service. It has three
  implementations:
  - `ChainBackend` (Sepolia through the Zama relayer; a local Hardhat node with `MockFhevmInstance`);
  - `DemoBackend` (in memory: the same rules in plaintext, labelled as demo, never "verified").
- **`src/game/useWardensGame.ts`:** the Wardens' game loop, for solo and for the Wardens' side of PvP. It handles
  the plan, "Ask the Lantern Keeper" (belief-greedy from `shared/sim.ts`, public data only), the caught-bit decrypt
  after every move, surfacings, `resolve` with retries, and "Force Tinsel's step" in PvP.
- **`src/components/Pvp.tsx`:**
  - The lobby shows the Wardens player's full address with a Copy button.
  - `FugitiveScreen` polls the game and user-decrypts every new position handle (EIP-712; only the fugitive is on
    the ACL).
  - The pad unlocks only after the current turn's caught bit is checked.
  - Either player's browser can settle the game; the other picks up the result.
- **`src/components/EndScreen.tsx`:** public-decrypts the trail, animates it, and runs `shared/replay.ts`. It shows
  "Verified onchain" only when a `resolve` transaction (ours or the other player's) succeeded on a real chain.
- **Wallets:** an injected wallet (wagmi), or a guest wallet: a throwaway key generated in the browser and kept in
  `localStorage`, funded from the injected wallet (Sepolia) or with `hardhat_setBalance` (local only).
- **Robustness on a real network** (each item fixes a failure seen on Sepolia, see `docs/sepolia-run.md`):
  - every read, simulation, gas estimate and log query is pinned to a block no older than our latest receipt;
  - the gas limit is passed explicitly;
  - each relayer attempt is capped at 30 s and retried;
  - the RPC transport has a 30 s timeout and 5 retries;
  - `resolve` is retried with a fresh proof;
  - `timeoutStep` is simulated against the pending block, because its outcome depends on `block.timestamp`;
  - event queries use windows of at most 5,000 blocks. A browser that joined a game finds its start block by walking
    back, and the end screen retries its load.

## Shared code: `shared/`

- `grid.ts`: plaintext board helpers (neighbours, danger cells, one-hot ↔ cell).
- `replay.ts`: the off-chain replay. The contracts' tests, `e2e-sepolia.ts`, `verify-game.ts` and the end screen all
  use it.
- `sim.ts`: a plaintext simulator with an exact mirror of the bot step, an exact Bayesian belief over Tinsel's cell
  from public clues, and Warden strategies (random, chase, belief-greedy, oracle).

## Scripts

| Script | Network | Sends txs | Purpose |
| --- | --- | --- | --- |
| `contracts/scripts/verify-game.ts` | any | no | Re-verify a finished game: events, public decrypts, KMS proof check, forged-proof check, replay |
| `contracts/scripts/sepolia-status.ts` | sepolia | no | Balances, deployed code vs artifact, all games' status |
| `contracts/scripts/e2e-sepolia.ts` | sepolia / localhost | yes | A full solo game by script, with measurements written to `docs/sepolia-run.md` |
| `contracts/scripts/spike-sepolia.ts` | sepolia | yes | The first deploy and the riskiest-assumption test |
| `contracts/scripts/simulate.ts` | none | no | Balance simulator sweep |
| `contracts/scripts/relayer-check.ts`, `diag-resolve.ts`, `tx-receipts.ts`, `find-deploy-tx.ts` | sepolia | no | Diagnostics |
| `frontend/scripts/screens.mjs` | local / demo / sepolia | yes (not demo) | Playwright: plays solo games, takes screenshots |
| `frontend/scripts/pvp.mjs` | local / sepolia | yes | Playwright: a PvP game in two browser contexts, with replay assertions |
| `frontend/scripts/test-signer.mjs` | sepolia | – | A test-only EIP-1193 bridge: the page's `window.ethereum` forwards to the Node process, which holds the test key |

## Lint decisions

`contracts/.solhint.json` turns off three gas-hint rules, which are not correctness rules:

- `gas-increment-by-one` (use `++i`);
- `gas-strict-inequalities`;
- `gas-indexed-events` (index `turn`).

Following them would change the deployed bytecode or the event ABI. The source in this repo then would no longer match
the Sepolia contract byte for byte, and indexing `turn` would break existing event decoding. Every other rule runs
with `--max-warnings 0`. NatSpec is complete. Comments don't change the bytecode, because the build sets
`bytecodeHash: "none"`.

## Known limitations

- There is no onchain trail verification. The replay is off-chain, over KMS-signed decryptions. The contract itself
  verifies only the caught bit.
- There is no stake and no deadline for `resolve`. A finished game can stay Active until someone resolves it.
- PvP has no matchmaking: the players exchange an address and a game number themselves.
- Contract source is not verified on Etherscan (no API key was available).
- The frontend uses `@zama-fhe/relayer-sdk` 0.4.x (`createInstance`), which logs a deprecation warning. It works
  against the testnet relayer (checked in `docs/sepolia-run.md`).
