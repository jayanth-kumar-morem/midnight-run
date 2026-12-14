# S2 report: full contract (council M2), Mon 14 Dec 2026

**Status: S2_DONE NEEDS_FUNDING.**
- The contract is feature-complete: surfacing, resolve with an onchain KMS proof check, the trail and its reveal, and PvP with timeout.
- **36/36 mock tests pass.** That is 15 from S1 plus 21 new.
- The plaintext simulator ran and tuned the bot step.
- `scripts/e2e-sepolia.ts` played a full solo round with an onchain-verified resolve and trail replay, as a dry run on a local node.
- **Sepolia was not run.** The DEPLOYER, PLAYER1 and PLAYER2 wallets still hold 0 ETH (block ~12335678). No faucet was tried.

## What was built (`contracts/contracts/MidnightRun.sol`)

**Surfacing.** After Tinsel's step on turns 3, 6 and 9 (`isSurfaceTurn`), the contract calls `FHE.makePubliclyDecryptable(pos)` and emits `Surfaced(id, turn, posHandle)`, which carries the handle only.
- In solo this happens inside `moveWardens`. In PvP it happens after the fugitive's move or timeout step.
- The next turn's handle is private again.

**Trail.** `trail[0]` is the spawn; each later entry is `pos` after a fugitive or bot step.
- A solo game has 1 + turns entries. A PvP game has no fugitive step after turn 10, so it has one fewer.
- The handles are readable through the `trailHandles(id)` view. They are private until `resolve`.

**`resolve(id, abiEncodedCleartexts, decryptionProof)`**
- Builds `handles = [toBytes32(g.caught)]` from storage, then calls `FHE.checkSignatures`.
- If `caught` is true the game becomes `Caught`. If not caught and `turn >= maxTurns` it becomes `Escaped`. Otherwise it reverts with `NotOver`.
- Replay protection: the status leaves `Active` exactly once, so a second resolve reverts with `GameNotActive`. Stale proofs and proofs from other games fail the signature check, because the handle comes from storage.
- At the end it calls `makePubliclyDecryptable` on every trail entry, then emits `Resolved(id, status)` and `TrailRevealed(id, handles[])`.
- Anyone can call it, since it is proof-gated.

**PvP**
- `createPvP(wardens)`: the caller is the fugitive. The spawn is random, exactly as in solo. A zero or self `wardens` address reverts with `InvalidWardens`.
- ACL: `_grant` applies `FHE.allowThis` plus `FHE.allow(pos, fugitive)` to every new position handle. **The Wardens' player is never allowed.** Solo still uses `allowThis` only.
- Turn order: `Phase { Wardens, Fugitive }`.
  - `moveWardens` runs the capture check and passes the turn to the fugitive. After turn 10 it does not; the game then waits for `resolve`.
  - `moveFugitive(id, externalEuint8 dir, proof)` uses `FHE.fromExternal`. Directions are 0 = N, 1 = E, 2 = S, 3 = W, 4 = stay. Each candidate is accepted only if `eq(d, k)` and it is on the grid and not onto a Warden. Otherwise Tinsel silently stays.
  - Events and execution gas are identical whether the move is legal or not.
- `timeoutStep(id)`:
  - Anyone may call it once `FUGITIVE_TIMEOUT` (180 s) has passed since the Wardens' move.
  - It runs the solo bot step and emits `FugitiveTimedOut` and `FugitiveMoved`.
  - Before the timeout it reverts with `TimeoutNotReached(id, readyAt)`.
- **Bot step changed: a third pass makes it uniform when unconstrained.** The S1 two-pass rule sent Tinsel West 56% of the time when all four directions were safe, which players would notice and exploit.
  - Pass 3 now picks direction `r & 3` if it is safe; passes 1 and 2 (bits 2..5) are the fallback. All passes use the same random byte.
  - When all directions are safe the step is uniform. The contract test from cell 19 gave 34/34/27/25 out of 120.
  - When some directions are blocked it is still biased, and the NatSpec says "Biased overall; not uniform".
  - Cost: about 12 more FHE ops.
- **New views:** `getGame` now returns a `GameInfo` struct (it adds `phase` and `trailLength`), plus `trailHandles` and `isSurfaceTurn`. `isCaughtProofValid` (the view preflight) is kept.
- **New errors** (all plaintext): `NotFugitive`, `NotPvP`, `WrongPhase`, `NotOver`, `TimeoutNotReached`, `InvalidWardens`.
- `moveWardens` was refactored with a `_checkPawnMoves` helper to satisfy solhint's complexity rule.

## Supporting code

- **`shared/replay.ts`, an off-chain trail replay.** It takes only public data: the trail, pawns per turn, the surfacings and the outcome. It checks seven things:
  1. the spawn is in rows 2-3
  2. every step is a stay or orthogonal
  3. Tinsel never steps onto a Warden
  4. Tinsel is frozen after capture
  5. the surfaced cells match the trail
  6. the outcome matches the first Warden landing
  7. in solo, the flee rule holds

  The tests, the e2e script, and later the frontend end screen use it.
- **`shared/sim.ts`, the simulator.** Its bot step mirrors the contract exactly, including the new pass 3. It contains an exact Bayesian belief filter that uses public information only, and four Warden strategies. `contracts/scripts/simulate.ts` runs the sweep.
- **`contracts/scripts/e2e-sepolia.ts`**: balance check (NEEDS_FUNDING below 0.02 ETH), deploy or reuse, `startSolo`, then up to 10 turns. Each turn it public-decrypts `caught` and, on surfacing turns, the surfaced position. It then calls `resolve` with the KMS proof (`checkSignatures` onchain), decrypts the trail in one relayer call, runs the replay and appends to `docs/sepolia-run.md`. The Wardens play belief-greedy using public data only.
- **Harness:** `MidnightRunHarness.startPvPAt` was added (test only).

## Tests: `npx hardhat test`, 36 passing, 0 failing

The 15 S1 tests are still green. The event test was updated: `Surfaced` is now allowed, but only on turn 3 and only carrying that turn's position handle. The 21 new tests in `test/MidnightRunS2.ts`:

| Area | Test |
|---|---|
| surfacing | over 10 turns, `pos` is publicly decryptable and `Surfaced` is emitted only after turns 3, 6 and 9; the decrypted surfacing equals the true cell; public decrypt fails on other turns |
| surfacing | the turn-3 handle stays public; the turn-4 handle is private |
| resolve | Caught: a deterministic cornering scenario. A valid proof gives `Caught`, `TrailRevealed` equals `trailHandles`, every trail handle is public, the batch-decrypted trail equals the positions recorded each turn, and the replay passes with catch turn 4 |
| resolve | Escaped after 10 turns; replay passes |
| resolve | the replay detects a tampered (non-adjacent) trail |
| resolve | `NotOver` when not caught before the final turn |
| resolve | forged cleartext reverts; a stale proof from the previous turn reverts; another game's valid proof reverts here but resolves its own game |
| resolve | double resolve gives `GameNotActive`; moves after resolve give `GameNotActive` |
| resolve | the trail is private (no public decrypt, no address ACL) until resolve |
| bot step | the step from an all-safe cell is roughly uniform over N/E/S/W (pass 3) |
| PvP | `createPvP` roles; `InvalidWardens` for zero or self; spawn in rows 2-3 |
| PvP | over 3 turns, the fugitive is ACL-allowed and can user-decrypt every new pos handle; the Wardens' player and the deployer are not allowed, and the Wardens' user-decrypt fails |
| PvP | turn order and roles: `WrongPhase` both ways, `NotFugitive`, `NotPvP` for solo games (`moveFugitive` and `timeoutStep`) |
| PvP | N/E/S/W move correctly; 4 means stay |
| PvP | off-grid E, off-grid S, onto a Warden, and an unknown value (9) all stay silently. Their event lists are identical to a legal move's, and execution gas net of calldata is identical across all five |
| PvP | capture freezes the fugitive and resolves to `Caught` |
| PvP | surfacing happens after the fugitive's move on turn 3 only |
| PvP | `timeoutStep`: `WrongPhase` before the Wardens move; `TimeoutNotReached` at 0 s and at 175 s; works at 185 s; emits `FugitiveTimedOut` and `FugitiveMoved`; the step follows the flee rule; the turn returns to the Wardens; the fugitive keeps ACL |
| PvP | a full game to turn 10: no fugitive phase after the last Wardens' turn, trail length 10, `NoTurnsLeft`, resolves `Escaped` |
| HCU | PvP `moveWardens`, `moveFugitive`, `timeoutStep`, solo `moveWardens` and `resolve` are all under 20M / 5M |
| gas | `resolve` with a full 11-entry trail is under 1M gas |

## HCU and gas (Hardhat FHEVM mock only; Sepolia not measured)

| tx | global HCU (limit 20M) | HCU depth (limit 5M) | gas (mock) |
|---|---|---|---|
| `startSolo` / `createPvP` | 269,096 | 269,032 | 324,048 |
| solo `moveWardens` (capture + 3-pass bot step) | 2,388,000 (11.9%) | 894,000 (17.9%) | 785,876–786,617; 814,827–815,387 on surfacing turns |
| PvP `moveWardens` (capture only) | 139,000 | 139,000 | – |
| PvP `moveFugitive` | 1,311,000 (6.6%) | 479,000 (9.6%) | 532,711 |
| PvP `timeoutStep` | 2,249,000 (11.2%) | 894,000 (17.9%) | 703,312 |
| `resolve` | 0 | 0 | 156,605 (2-entry trail); 331,280 (8); 408,793 (11) |
| deploy `MidnightRun` | – | – | 3,273,704 |

- **No mitigation tier was needed.**
- Gas per `moveWardens` turn is identical across games with different hidden positions, captured or not. It depends only on public state: the turn and surfacing, and plaintext pawn storage. This is tested.

## Simulator results (plaintext, 1,000 solo games per cell; oracle column 500)

Strategies:
- **random**: random legal Warden moves.
- **chase-likeliest**: human-like; every Warden walks toward the most likely cell, which is the last surfacing.
- **belief-greedy**: one-step lookahead on the exact public Bayesian belief.
- **oracle-greedy**: the same heuristic given the true position. It serves as a heuristic check, not an upper bound (see the note below).

`(tX)` is the mean catch turn.

| variant | random | chase-likeliest | belief-greedy | oracle-greedy |
|---|---|---|---|---|
| **current: pawns [1,4,6], surface 3/6/9, 10 turns** | **0.8% (t8.3)** | **37.5% (t9.5)** | **90.2% (t5.3)** | 15.8% (t7.0) |
| pawns [0,3,7] | 0.8% | 31.5% | 78.5% | 25.4% |
| pawns [2,3,5] | 0.4% | 16.0% | 88.8% | 22.8% |
| surface 2/4/6/8 | 0.8% | 51.2% | 59.4% | 15.8% |
| surface 4/8 only | 0.8% | 13.8% | 66.8% | 15.8% |
| surface 3/6/9, 12 turns | 0.9% | 46.3% | 92.9% | 18.4% |
| 8 turns (surface 3/6) | 0.3% | 8.8% | 88.7% | 11.4% |

- **Decision: keep the council's config** (Wardens on [1,4,6], surfacing on 3/6/9, 10 turns).
  - Random clicking almost never wins. A simple chase wins about 1 game in 3. A careful player who reasons about where Tinsel can be usually wins.
  - That is "winnable but not trivial".
- **Sanity checks on the simulator:**
  - The belief always contained the true cell (1401/1401 checks).
  - The exact step distribution matched 160k samples.
  - With no surfacing at all, belief-greedy still catches 55% (on the old 2-pass rule).
- **Why the oracle column is low:** the greedy heuristic simply chases a known point, and Tinsel always flees one step ahead. The trap-oriented scoring only shines with uncertain beliefs. This is a limitation of the heuristic, not a game property, so don't quote the oracle column as an upper bound.
- **Before the S2 bot change**, with the 2-pass rule: random 0.4%, chase 32.3%, belief-greedy 93.3%.

## Sepolia status

- **NEEDS_FUNDING.** `e2e-sepolia.ts` printed `NEEDS_FUNDING: deployer has 0.0 ETH, need >= 0.02` and sent nothing. The S1 `spike-sepolia.ts` has also not been run on Sepolia.
- Dry run on a temporary local `npx hardhat node` (FHEVM mock):
  - Belief-greedy Wardens using public data caught Tinsel on turn 7, with surfacings at cells 25 (turn 3) and 24 (turn 6).
  - `resolve` with `checkSignatures` succeeded, and the 8-handle trail `[19,18,26,25,24,24,24,24]` came back in one decrypt call.
  - All 7 replay checks passed.
  - `spike-sepolia.ts` also passed its dry run against the S2 contract: proof valid, and a forged cleartext reverted.
  - The node was killed afterwards and port 8545 is free.
- Recorded in `docs/sepolia-run.md`, with the commands to run once the deployer has ≥0.02 ETH.
- The S1 read-only check (`scripts/relayer-check.ts`) already showed the legacy relayer SDK and the KMS proof verification working on Sepolia today.

## Deviations and notes

1. **Bot step changed from the council's 2-pass to 3-pass.** This is a gameplay fix for strong predictability: West 56%. The council §5 wording "biased; do not call it uniform" still holds overall; the step is uniform only when all four directions are safe. HCU rose from 1.82M to 2.39M.
2. **Candidate order is now N, E, S, W** (it was E, W, S, N in S1). This matches the PvP direction encoding 0..3.
3. **The trail records positions after fugitive steps only**, with `trail[0]` as the spawn. The capture check for turn t uses `trail[t-1]`, and the replay follows the same convention.
4. **PvP allows stepping next to a Warden.** Only stepping onto one is blocked, per the S2 spec.
5. **`FUGITIVE_TIMEOUT = 180 s`** is a constant chosen for a 2-browser demo. There is no Wardens-side timeout; a stalled Wardens player only stalls their own game.
6. **`resolve` is permissionless** (anyone holding a valid proof). The S1 view `isCaughtProofValid` stays as a UI preflight.
7. **The onchain `verifyTrail` stretch goal was not done** (descoping order #2). The trail is verified off-chain by `shared/replay.ts`.
8. **Lint**:
   - solhint: 0 errors; the remaining warnings are NatSpec and gas-style.
   - eslint, prettier, `tsc`: clean.
   - `shared/` is formatted with Prettier defaults (80 columns), since it has no config of its own.
9. **Housekeeping**:
   - A temporary local hardhat node was started for the dry runs and killed.
   - No GitHub repo, no push, no deploy. No keys printed.
   - Throwaway check scripts in `/tmp` and `contracts/scripts/_simcheck.ts` were deleted.
