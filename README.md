# Midnight Run: Catch the Tinsel Thief

> **Disclaimer:** This project is not audited, endorsed or operated by Zama. Use at your own risk.

A hide-and-seek game on Zama's FHEVM (Sepolia testnet), built for the Zama Developer Program, Season 5 (confidential
gaming).

- Tinsel the soot-sprite has stolen the town star and is hiding somewhere in a snowy 8x4 town. Nobody can see where.
  In solo mode the contract hides Tinsel, and no address is granted access to its position, the deployer included.
- You move three Lantern Wardens to close the net. Tinsel surfaces only on turns 3, 6 and 9. Every turn, the
  contract tells the world one bit: caught or not.
- When the game ends, the whole escape route is decrypted and replayed in your browser, so you can check that
  Tinsel never cheated.

![Solo board, mid-game](docs/screens/sepolia-04-board-midgame.png)

## The idea in one sentence

On a public chain a hidden mover needs someone to hold the secret, and with commit-reveal that someone can teleport
undetected until the reveal. Here the contract is both the hider and the referee: it moves Tinsel on a ciphertext that
no address, not even the deployer, is granted access to, so if the position were public there would be no game.

Commit-reveal can hide a position, but it can't enforce move legality before the reveal. A ZK proof per move could, at
the cost of a circuit and a prover in the client. Here the legality check runs on the ciphertext itself, inside the
same transaction as the move.

## Status

| | |
| --- | --- |
| Contract (Sepolia) | `MidnightRun` at [`0xE551396c3Af3051bBe59438d408e04E9f8534312`](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312). The runtime code is byte-for-byte the build of this repo's `contracts/` (`scripts/sepolia-status.ts` checks it). Source is not verified on Etherscan: we had no Etherscan API key. |
| Played on Sepolia | 10 finished solo games (7 caught, 3 escaped) and 4 PvP games with two wallets (1 escaped, 3 caught), each settled by `resolve` with an onchain KMS proof check. See [PvP on Sepolia](#pvp-on-sepolia). Every transaction is listed in [`docs/sepolia-run.md`](docs/sepolia-run.md). |
| Frontend | Runs locally (`npm run dev`). Not hosted publicly yet. Hosting is prepared in `vercel.json`; see [`docs/hosting.md`](docs/hosting.md). |

## How to play

**Solo (about 10 transactions, one per turn):**

1. Connect a wallet on Sepolia, or create an in-browser guest wallet and fund it with a little Sepolia ETH.
2. "Play solo" starts a game (`startSolo`). Tinsel spawns somewhere in the bottom two rows.
3. Each turn, move each Warden one street (or keep it in place) and press "Move Wardens". "Ask the Lantern Keeper"
   suggests a sweep computed from public clues only.
4. After each move, the contract checks for a capture on the ciphertext. The app decrypts the public "caught" bit.
   Tinsel then takes a flee-biased random step in the same transaction.
5. On turns 3, 6 and 9 Tinsel surfaces and the board shows where it was. "Show footprints" shades every cell where
   Tinsel could be, given the public clues.
6. Catch Tinsel within 10 turns to win. Either way, `resolve` settles the game onchain and the escape route is
   replayed.

**PvP (two browsers, two wallets):**

1. The Wardens player opens "PvP (2 browsers)" and sends their address (shown with a Copy button) to the other player.
2. The Tinsel player pastes it and presses "Create game" (`createPvP`).
3. The Wardens player joins with the game number. The Wardens move first, then the two players alternate.
4. Tinsel steers with encrypted directions (N/E/S/W/Stay). Only Tinsel's wallet can decrypt Tinsel's position: the app
   asks for one EIP-712 signature and then shows it privately. A blocked move (off the grid or onto a Warden) silently
   becomes a stay, and onchain it looks exactly like any other move.
5. If Tinsel does not move within 180 seconds, anyone can press "Force Tinsel's step" (`timeoutStep`). Tinsel then
   takes the same flee-biased random step the solo bot uses.

| Tinsel's private view (PvP) | The Wardens' view (PvP) |
| --- | --- |
| ![Tinsel's private view](docs/screens/11-pvp-tinsel.png) | ![The Wardens' view](docs/screens/12-pvp-wardens.png) |

## What is encrypted, and who may decrypt it

**Solo** (the contract is the fugitive):

| Value | Type | ACL | Who can decrypt, and when |
| --- | --- | --- | --- |
| Tinsel's position `pos` | `euint32`, one-hot over 32 cells | `FHE.allowThis` only | **No address.** The contract only computes on it. |
| `pos` after turns 3, 6, 9 | that turn's handle | + `FHE.makePubliclyDecryptable` | Anyone, through the relayer, for that one handle only. The next turn's handle is private again. |
| `caught` (accumulated) | `ebool` | `allowThis` + `makePubliclyDecryptable` after every Wardens' move | Anyone, every turn. It is the only bit the game publishes. |
| `trail[i]`, the position after each step | `euint32[]` | `allowThis`; `makePubliclyDecryptable` in `resolve` | Anyone, only after the game is resolved |
| Step and spawn randomness | `euint8` from `FHE.randEuint8` | none; never stored | No address |
| Wardens, turn, status, timestamps | plaintext | – | Everyone |

**PvP** is the same, except:

- every new `pos` handle also gets `FHE.allow(pos, fugitive)`. The fugitive user-decrypts it with an EIP-712 signature.
  The Wardens' player is never granted access.
- The direction is an encrypted `euint8` input (`externalEuint8` plus an input proof, read with `FHE.fromExternal`).
  It is used once and never stored or granted to anyone.

The deployer gets no `FHE.allow` anywhere. The tests check the ACL directly for the deployer, the Wardens' player and
other addresses (`test/MidnightRun.ts`, "grants no address … ACL access"; `test/MidnightRunS2.ts`, "only the fugitive
can user-decrypt pos").

**Events and errors carry public data only:** plaintext Warden cells, turn numbers and opaque handles. No event or
error contains a position, a direction, a hit-or-miss flag, or whether a PvP move was a no-op. Reverts depend on
plaintext state only. A test checks the events.

## Randomness (honest version)

- **Spawn:** `1 << (16 + FHE.randEuint8(16))`. It is uniform over the 16 cells of rows 2–3, out of the Wardens' reach.
- **Tinsel's step (solo, and PvP timeouts):** a flee-biased random walk, **not uniform**. One encrypted random byte
  drives three passes. A neighbour is "safe" if it is not a Warden cell and not next to one.
  1. Take the last safe candidate, so Tinsel always moves when a safe cell exists.
  2. Override with each safe candidate whose random bit is set.
  3. Override with candidate `r & 3` if it is safe.

  When all four directions are safe the step is uniform (a test checks this statistically). When some are unsafe,
  the fallback passes favour later directions in N, E, S, W order. If no neighbour is safe, Tinsel stays.
- It is not a smart AI. It flees one step at a time and does not plan.
- FHE randomness can't be re-derived by anyone. The replay therefore checks that every step obeyed the rules (legal,
  safe whenever possible). It does not check which random number was drawn.

The board and the turn count were tuned with a plaintext simulator (`shared/sim.ts`, 1,000 solo games per setting,
`contracts/scripts/simulate.ts`). Wardens moving at random catch Tinsel in 0.8% of games. A simple chase toward the
last sighting catches 37.5%. One-step lookahead on the exact public belief (what "Ask the Lantern Keeper" uses)
catches 90.2%, on average on turn 5.3. These are simulator numbers, not onchain measurements.

## How to verify a game

There are three independent checks, from weakest to strongest:

1. **The end screen.** After `resolve`, the app decrypts the trail and replays it in your browser
   (`shared/replay.ts`), using only public data: the decrypted trail, the `WardensMoved` events and the surfacings.
   It checks:
   - the spawn is in rows 2–3;
   - every step is a stay or one orthogonal step;
   - Tinsel never steps onto a Warden;
   - Tinsel is frozen after capture;
   - the surfaced cells match the trail;
   - the outcome matches the first Warden landing;
   - in solo, the flee rule.
2. **Onchain proof check.** `resolve(id, cleartext, proof)` builds the handle list **from storage** and calls
   `FHE.checkSignatures`, which reverts unless Zama's KMS threshold signatures match that exact handle and cleartext.
   A proof for another game, an earlier turn or a forged cleartext is rejected (tested). The game can be resolved
   only once.
3. **Re-verify any finished game yourself.** The script below is read-only (no key, no transaction). It reads the
   events, decrypts the caught bit, the surfacings and the trail through the public relayer, then checks the KMS proof
   with the `isCaughtProofValid` view. It also checks that the same proof with a forged cleartext is rejected, and
   re-runs the replay:

   ```sh
   cd contracts && npm ci
   GAME_ID=12 npx hardhat run scripts/verify-game.ts --network sepolia
   ```

   On game 12 it printed `VERIFIED: every check passed` (14 checks; trail `[29, 30, 29, 29, 29]`, caught on turn 4).

## Threat model and trust assumptions

- **Zama's threshold KMS and coprocessor.** Confidentiality rests on Zama's FHEVM: the coprocessor computes on
  ciphertexts and the threshold KMS decrypts only what the ACL allows. If the KMS threshold were compromised, positions
  could be decrypted. We do not claim that "nobody can ever decrypt". We claim that no address, including the
  deployer, is granted access in solo mode.
- **The Zama relayer** relays decryptions. It cannot forge results: every public decryption that changes game state
  is checked onchain against KMS signatures.
- **What observers learn:** Warden moves, turn numbers, the caught bit every turn, the three surfacings, and (after
  `resolve`) the full trail. In PvP they also learn that the fugitive sent a move, but not its direction or whether it
  was a no-op. Calldata holds only the encrypted input and its proof.
- **Gas as a side channel:** a mock test checks that `moveWardens` gas is identical across games with different
  hidden positions, captured or not, and that illegal PvP moves cost the same gas as legal ones. On Sepolia,
  `moveWardens` used between 1,453,285 and 1,463,832 gas on non-surfacing turns. We did not analyse where that spread
  comes from, so we don't claim constant gas on Sepolia.
- **Out of scope:**
  - a PvP fugitive who tells the Wardens where they are (collusion);
  - a player who never calls `resolve`. Anyone can resolve a finished game with a public proof; there is no deadline
    or stake;
  - frontend supply chain. The guest wallet keeps a throwaway key in `localStorage`; it is meant for small testnet
    amounts only.
- **Testnet only.** No real money, no tokens, no prizes in the game.

## Measured numbers

All Sepolia numbers come from real transactions on 14 Dec 2026, listed with hashes in
[`docs/sepolia-run.md`](docs/sepolia-run.md).

| | Sepolia (measured) |
| --- | --- |
| `startSolo` gas | 1,179,507 |
| `moveWardens` gas (solo: capture check plus bot step) | 1,453,285–1,463,832; 1,570,631–1,580,989 on surfacing turns |
| `resolve` gas | 895,430–1,029,540 for 5–7 trail handles; 1,405,777–1,405,789 for 11 |
| Decrypt latency of the caught bit, from receipt | 3.7–7.3 s (16 measurements) |
| Decrypt latency of the whole trail, one relayer call | 5.4–7.6 s (3 measurements) |
| `moveWardens` confirmation | 5–14 s |
| One UI turn, send to next send | 11–45 s |
| Cost of 11 solo games for one player | 0.000123 Sepolia ETH, at 0.00086–0.00141 gwei |

PvP numbers on Sepolia are in [PvP on Sepolia](#pvp-on-sepolia).

**HCU per transaction** comes from the Hardhat FHEVM mock's accounting (the documented per-op costs), not from
Sepolia. Limits are 20,000,000 global and 5,000,000 depth per transaction.

| tx | global HCU | HCU depth |
| --- | --- | --- |
| `startSolo` / `createPvP` | 269,096 | 269,032 |
| solo `moveWardens` | 2,388,000 (11.9%) | 894,000 (17.9%) |
| PvP `moveWardens` | 139,000 | 139,000 |
| PvP `moveFugitive` | 1,311,000 (6.6%) | 479,000 (9.6%) |
| PvP `timeoutStep` | 2,249,000 (11.2%) | 894,000 (17.9%) |
| `resolve` | 0 | 0 |

Gas on Sepolia is much higher than on the local mock (`moveWardens` 1.46M vs 0.79M; deploy 23.0M vs 3.27M). We report
both and did not investigate which network rule causes the difference.

## PvP on Sepolia

PvP ran end to end on Sepolia in game 14. Two Chrome windows played: Tinsel as PLAYER1, the Wardens as PLAYER2, driven by
`frontend/scripts/pvp.mjs --sepolia --force-timeout`.

- Tinsel stalled on turn 1. The Wardens forced the step (`timeoutStep`).
- On turn 2 Tinsel pushed into a Warden. The decrypted trail shows a silent stay, and the gas is inside the range of
  legal moves.
- Tinsel surfaced on turns 3, 6 and 9 and escaped after 10 turns. `resolve` verified the KMS proof onchain, both
  browsers replayed the trail, and `verify-game.ts` re-verified the game independently.

| | Sepolia, game 14 (measured) |
| --- | --- |
| `createPvP` gas | 1,294,733 |
| PvP `moveWardens` gas (capture check only) | 404,979–415,522 |
| `moveFugitive` gas (encrypted direction) | 1,092,342–1,092,386; 1,209,699–1,209,728 on surfacing turns |
| `timeoutStep` gas | 1,264,435 |
| `resolve` gas (10 trail handles) | 1,284,768 |
| Tinsel's click to tx sent (encrypt the direction, input proof, simulate) | 10–17 s (8 moves) |
| Whole game, 22 txs | 711 s including a deliberate 180 s stall; 0.0000167 ETH |

Game 14 found three UI issues: both browsers racing to `resolve`, a pad that re-enabled for a moment, and PvP
footprints that used the solo bot's model. All three were fixed. Three more PvP games on Sepolia (16–18) then found and
fixed two more issues: the joining player's end screen sometimes failed to load the trail, and Tinsel's pad stayed
live after a catch. The last game, 18, ran the final code: caught on turn 3, 7 txs, **0 reverted**, the replay passed
in both browsers, and `verify-game.ts` re-verified it. Details are in [`docs/sepolia-run.md`](docs/sepolia-run.md)
(sections S5 and S6).

| | PvP timing on Sepolia (games 16–17) |
| --- | --- |
| Tinsel's click to tx sent (encrypt the direction) | 7–15 s |
| The Wardens' click to tx sent | 1–3 s |
| One full round (Wardens' move to the next Wardens' move) | 31–48 s |

| Tinsel's view on Sepolia (game 18) | End screen, Wardens (game 18) |
| --- | --- |
| ![Tinsel on Sepolia](docs/screens/sepolia-11-pvp-tinsel.png) | ![PvP end screen](docs/screens/sepolia-13-pvp-end-wardens.png) |

## Run it locally

Requirements: Node.js and npm (tested with Node 22). Playwright scripts use the system Chrome.

```sh
git clone <this repo> && cd midnight-run
cd contracts && npm ci && npm test          # 39 tests (Hardhat FHEVM mock + shared code)
cd ../frontend && npm ci && npm run build   # type-check and production build
```

There are three ways to play:

| Mode | How | What is real |
| --- | --- | --- |
| Sepolia (default) | `cd frontend && npm run dev`. Connect a wallet on Sepolia, or create a guest wallet and fund it | Real FHEVM on Sepolia through the Zama relayer, against the contract above (override it with `VITE_MIDNIGHT_RUN_ADDRESS`) |
| Local chain | `cd contracts && npx hardhat node` (deploys the contract), then `cd frontend && VITE_NETWORK=localhost npm run dev`. Use "Create guest", then "Local faucet" | The real contract on a local node with the FHEVM **mock** coprocessor (no real encryption) |
| Demo | `npm run dev`, then open `/?demo=1` | Nothing: the same rules in browser memory, no chain, no FHE. The app labels it as demo mode and never shows "Verified onchain". |

Other useful commands:

| Command | What it does |
| --- | --- |
| `cd contracts && npm run lint` | solhint (zero warnings), eslint, prettier |
| `cd frontend && npm run lint` | oxlint |
| `cd contracts && npx hardhat run scripts/simulate.ts` | plaintext balance simulator |
| `cd contracts && GAME_ID=… npx hardhat run scripts/verify-game.ts --network sepolia` | read-only verification of a finished game |
| `cd frontend && node scripts/screens.mjs [--demo]` | Playwright: plays solo games and saves `docs/screens/` |
| `cd frontend && node scripts/pvp.mjs [--force-timeout]` | Playwright: plays a PvP game in two browser contexts (two wallets), with checks |
| `cd frontend && npm run sync-abi` | copies the ABI after recompiling the contract |

The `--sepolia` modes of `screens.mjs` and `pvp.mjs`, and the `e2e-sepolia.ts` / `spike-sepolia.ts` scripts, sign with
test keys from a private env file **outside** this repository. For the Playwright scripts, the key stays in the Node
process and never reaches the page or the bundle. No key is in this repository or in the frontend.

## What we do NOT claim

- The randomness is **not** uniform and **not** replayable. Tinsel's step is a flee-biased random walk, and FHE
  randomness cannot be re-derived. The replay checks that the rules were followed, not which random number was drawn.
- We do **not** claim that "nobody can ever decrypt". The trust assumption is Zama's threshold KMS and coprocessor.
  What holds is that no address, including the deployer, is granted access to Tinsel's position in solo.
- We do **not** claim to be the first hidden-movement game onchain, or that no other entry does this.
- We do **not** claim that commit-reveal can't hide movement. It can't enforce legality before the reveal; ZK proofs
  could, at circuit cost.
- Illegal moves are **not** rejected. A PvP move off the grid or onto a Warden silently becomes a stay, by design, so
  that observers can't tell it apart from a real move.
- Tinsel is **not** a smart AI.
- We do **not** claim constant gas on Sepolia (see the threat model). Every HCU, gas and latency number above was
  measured, and each says where.
- Testnet only: no mainnet, no real money, no prizes in the game.
- No onchain trail verification: the trail replay runs off-chain (in the browser or in `verify-game.ts`), on data whose
  decryption is KMS-signed. The contract itself verifies only the caught bit.

## Repository layout

| Path | What |
| --- | --- |
| `contracts/` | Hardhat project (based on [zama-ai/fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template)): `MidnightRun.sol`, `GridMasks.sol`, tests, scripts |
| `frontend/` | Vite + React + TypeScript, wagmi/viem, `@zama-fhe/relayer-sdk`; Playwright scripts in `frontend/scripts/` |
| `shared/` | Grid helpers, the replay checker and the simulator, used by the contracts' tests and scripts and by the frontend |
| `docs/` | `sepolia-run.md` (every Sepolia tx and measurement), `API-NOTES.md`, `hosting.md`, `screens/` |
| `pipeline/` | Build reports, one per step |

More detail on how the pieces fit together is in [ARCHITECTURE.md](ARCHITECTURE.md).

## License

MIT (see `LICENSE`). `contracts/` is derived from the Zama FHEVM Hardhat template; its original BSD-3-Clause-Clear
licence is kept at `contracts/LICENSE`. Tinsel and the Lantern Wardens are original characters.
