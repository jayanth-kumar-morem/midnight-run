# S6 report: freeze and cleanup

## Final state

| | |
| --- | --- |
| Final code/docs commit | `38d5b4d6ee6e97972ac88f0776be1e4409cd09f6` ("S6: final Sepolia checks (games 15-18), two PvP fixes, docs") |
| Tag | `v1.0-submission` is on the commit that adds this report. That commit's only parent is `38d5b4d`, and it changes nothing but this file. Pushed to the private repo. |
| Repo | https://github.com/jayanth-kumar-morem/midnight-run (**PRIVATE**; only commits and the tag were pushed) |
| Contract (Sepolia) | `MidnightRun` [`0xE551396c3Af3051bBe59438d408e04E9f8534312`](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312). **Unchanged.** `sepolia-status.ts` after the final commit says the runtime code (14,448 bytes) matches the artifact byte for byte. `contracts/contracts/` has no diff in S6 |
| Tests | **39 passing** (`contracts`, `npm test`: 36 contract tests on the FHEVM mock + 3 shared-belief tests) |
| Lint | contracts: solhint (0 warnings, `--max-warnings 0`), eslint, prettier — clean. frontend: oxlint — clean |
| Build | `frontend`: `tsc -b && vite build` OK (the only output is Vite's advisory about a chunk over 500 kB) |
| Games on the contract | `nextGameId` = 19. Finished: solo 3, 4, 5, 6, 8, 9, 10, 12, 13, 15; PvP 14, 16, 17, 18 |
| Balances after S6 | PLAYER1 0.011841 ETH, PLAYER2 0.011985 ETH, DEPLOYER 0.025965 ETH (unused in S6) |

## What S6 did

1. **Final gates**, at the start and again after the code changes: 39 tests, both lints and the build all green.
2. **Solo round by script on the live contract** (`e2e-sepolia.ts`, PLAYER1) — **game 15, Caught on turn 5**:
   - `resolve` succeeded on the first try;
   - 7/7 replay checks;
   - `verify-game.ts`: VERIFIED;
   - recorded in `docs/sepolia-run.md` ("e2e solo round, game 15, S6").
3. **PvP through the two-browser UI on Sepolia** (PLAYER1 Tinsel, PLAYER2 Wardens; `pvp.mjs --sepolia`):
   - **Game 16: caught on turn 6; 13 txs, 0 reverted, a single `resolve`.** The S5 fixes held: one `resolve`, no
     double-click on the pad.
     - A new bug: the Wardens' end screen failed to load the trail ("Invalid parameters were provided to the RPC
       method"). The joining browser queried events over a 45,000-block range, and public RPC backends don't all
       accept that.
     - Fix: find the start block in 5,000-block windows and cache it, chunk every event query, retry the end-screen
       load, and correct the subtitle shown for a caught game when the replay is missing.
   - **Game 17 (after that fix): caught on turn 5; 11 txs, 0 reverted;** both end screens and the replay OK.
     - A new bug: Tinsel's pad unlocked after the catch. The two clicks failed in simulation, so no tx was sent.
     - Fix: the pad unlocks only on a "missed" net check, and stays locked with "Proving onchain…" once caught.
       `pvp.mjs` now fails if the pad is live after a catch.
   - **Game 18, the final code: caught on turn 3; 7 txs, 0 reverted;** both end screens and 6/6 replay checks in each;
     no UI errors.
     - The turn-2 blocked move was a silent stay (trail `[17, 25, 25]`).
     - `verify-game.ts`: VERIFIED.
   - Each fix was verified on the local node first (3 local PvP games, 0 reverted, plus a solo game), then on Sepolia.
   - Games 15–18 all re-verify with `verify-game.ts`.
4. **Docs:**
   - `docs/sepolia-run.md` has a new "S6" section with every tx of games 16–18, the issues and the timings;
   - README: Sepolia counts, the PvP section and a timing table;
   - ARCHITECTURE: the chunked log queries.
5. **Secret scan before pushing:** the three private-key values from `../private/.env`, plus key/PEM patterns and
   `.env` file names, checked against 132 files and the full git history. **No hits.**
6. **Processes.** I started and stopped, each by PID:
   - Vite dev servers on 5173 (Sepolia and local modes);
   - two Hardhat nodes on 8545.

   No ports are left open. I started **no** `caffeinate`. The caffeinate processes on the machine belong to Jay's other
   sessions and to the harness running this session, so I didn't touch them.

## Latest Sepolia game tx hashes

**Game 18: PvP, final code** (PLAYER1 = Tinsel, PLAYER2 = Wardens). Caught on turn 3; 7 txs, 0 reverted;
0.0000049 ETH.

| call | tx |
| --- | --- |
| createPvP | `0x32b5ebb2d4b47ed78a0dec2416c4f90babc1b52be1103002c4d7c615b5d12118` |
| moveWardens [9,12,14] | `0xe9674f8981858fbedf1fabda642eb85926527fba74c0b71f75bba73fb331f593` |
| moveFugitive | `0xc95b0f2776693127aee039d67dedc80d60d785c8b665b8bdb95c906da7d42372` |
| moveWardens [17,20,22] | `0x146aa809e0f26d68a07a1c034c3ad7e1051b0276b34cb58ca05045c35f77c343` |
| moveFugitive (blocked N, silent stay) | `0xfa01118f6e7d87563adb72beb2e9f99df4f91c4c78123255bf9b082e95a05911` |
| moveWardens [25,19,30] (catch) | `0x22997ba46eb151d7acab6a4267fb4c61855b6851670f71811c064bd6a871a38e` |
| resolve (KMS proof checked onchain) | `0x21c17a265c312887450a4168f61ec4831a47f031a023ceea4ef3cb1fd58001b1` |

**Game 15: solo, by script** (PLAYER1). Caught on turn 5; 0.000011 ETH.

| call | tx |
| --- | --- |
| startSolo | `0x7cbf1f8c7191384b01007e5cc3b31255d2c774c8c28388bc908288aaa341b1c1` |
| moveWardens t1 | `0x233d1413062f12e7d4d33d278ed382a574d2168050437adaae2c4d401963a79e` |
| moveWardens t2 | `0x59f76a3a9431f33b73c0350b7e5d44290c474ddd220f6e7c399eb95d81869007` |
| moveWardens t3 (surfacing) | `0x35a0ffed5cb32ad59dea937a11c51f70e46d5981dfa80a18c6e7b0d110db4acb` |
| moveWardens t4 | `0x8e47b74365deb1c13ddb307c0be6b53beaebad8700637f0ec1466f3744315ec7` |
| moveWardens t5 (catch) | `0x8917cc534982c8280c08681a6a043d622320170b59273c8441a4aea1748202e7` |
| resolve | `0xf214425ded6532f3337ce2950996066fc0b1a5e3873c40093dd345e96c76c771` |

**Games 16 and 17 (PvP):**
- game 16: createPvP `0x6e82986b446687e94899f24caa63dfe94b89784a55066401575261f9c9e0b8f8`, resolve
  `0x6e8a0d92aa5fa59b9e7a243b823ef9d577091a3faef4753c89b4c336b9c7a749`;
- game 17: createPvP `0x406405f4d5622c4ae53e9d3caa4ebe0a6ed1b73ec39cab6f7aef904ef5d04b47`, resolve
  `0x1e2e236d5223ababd3548d09037ebc632f21844a70ed4563395e357a5c6fd749`;
- every tx of both games is in `docs/sepolia-run.md`, section S6.

## 3-minute video: what can truthfully be shown

**PvP: yes.** It works on Sepolia with two wallets in two browsers. Game 18 ran the final code with 0 reverted txs.
Solo works on Sepolia in the UI (games 6, 8–10, 12, 13) and by script (game 15). There is no sonar, no lantern
probe, no "verify page" in the UI (the end-screen replay and `verify-game.ts` take its place), and no matchmaking.

### Screens that exist (reference screenshots in `docs/screens/`)

| Screen | What is on it | Screenshot |
| --- | --- | --- |
| Title | Kicker "Zama FHEVM · Christmas Eve". Heading "Midnight Run" / "Catch the Tinsel Thief", the story, three buttons, the wallet panel. Top-right badge: **"Sepolia · Zama relayer"** (or "Local Hardhat node · FHEVM mock" / "Demo mode · no chain, no FHE") | `sepolia-01-title.png` |
| "How the secret is kept" panel (on the title screen) | The insight paragraph and the ACL table (position, surfacing, "Caught?" bit, escape route, step randomness, Wardens) | `sepolia-02-how-it-works.png` |
| "Need test ETH?" panel (on the title screen) | Faucet links | – |
| Wallet panel | "Your wallet" and "Guest wallet" options | `sepolia-03-wallet-injected.png`, `03-wallet-guest.png` |
| Solo board ("Solo hunt #N") | Turn track 1–10 with eye icons on 3/6/9, status chip, "Under the hood" button, 8x4 town, three numbered lanterns, message line, controls, "Show footprints" toggle | `sepolia-04-board-midgame.png`, `sepolia-04b-board-mobile.png` |
| Surfacing | A flash on Tinsel's cell. The message reads "Turn N: Tinsel surfaces! Decrypting the sighting…", then "Tinsel was spotted on turn N. It has slipped back into the dark." A "seen just now" / "last seen N turns ago" marker stays on the board | `sepolia-05-surfacing.png` |
| Catch | Big **"CAUGHT!"** banner over the board; chip "CAUGHT", then "Proving onchain…" | `sepolia-06-caught.png` |
| End screen | "Tinsel is caught!" or "Tinsel escaped into the night". Subtitle, e.g. "The Lantern Wardens closed the net on turn N. The town star is safe.". Green badge "✔ Verified onchain: `resolve()` checked the KMS proof of the “caught” bit". "The escape route, revealed": an animated trail (0.75 s per step), "After turn N · cell M", the replay checks list (7 in solo, 6 in PvP) | `sepolia-07-replay.png`, `sepolia-13-pvp-end-*.png` |
| "Under the hood" drawer | Backend, contract link, "Ciphertext handles" (with each one's ACL), "Transactions" (Etherscan links, gas) | `sepolia-08-under-the-hood.png`, `sepolia-08b-under-the-hood-txs.png` |
| PvP lobby ("PvP: two browsers, one secret") | Panels "Play as Tinsel" ("Wardens player’s address" field) and "Play as the Wardens" ("Game number" field, "Your address (send it to the Tinsel player): 0x…") | `sepolia-10-pvp-lobby.png` |
| PvP, Tinsel's view ("PvP · You are Tinsel #N") | Board with Tinsel visible only to this player. Tag: "Only you can see this · decrypted with your EIP-712 signature". Direction pad; blocked directions are dashed. Help text: "A blocked move silently becomes a stay…" and "If you wait m:ss more, anyone can force a random step." | `sepolia-11-pvp-tinsel.png` |
| PvP, the Wardens' view ("PvP · Wardens #N") | Same as the solo board; while Tinsel moves, a countdown "If Tinsel does not move within m:ss, anyone can force a random step." | `sepolia-12-pvp-wardens.png` |
| PvP timeout | "Tinsel has stalled." with the **"Force Tinsel's step"** button | `sepolia-14-pvp-wardens-timeout.png` (game 14), `14-pvp-wardens-timeout.png` |
| Demo mode | Banner "Demo mode: same rules, played in your browser. No chain, no encryption, nothing is verified onchain." End badge "Demo mode: nothing was verified onchain" | `demo-*.png` |

### Exact button labels

- **Title:**
  - `Play solo (10 turns)` (shows `Starting…` while busy);
  - `PvP (2 browsers)`;
  - `Try the demo (no wallet, no chain)`.
- **Wallet panel:**
  - `Connect wallet` / `Disconnect`;
  - `Switch to Sepolia` (only on the wrong chain);
  - `Create guest`;
  - `Fund 0.02 ETH` (`Funding…`; Sepolia) or `Local faucet` (local node only);
  - `Forget`.
- **Solo board and the Wardens' PvP board:**
  - `Ask the Lantern Keeper`;
  - `Reset`;
  - `Move Wardens` (reads `Hold positions` when no Warden was moved);
  - `Under the hood`;
  - `Leave game`;
  - checkbox `Show footprints (where Tinsel could be, from public clues only)`;
  - PvP only, after 180 s: `Force Tinsel's step`.
- **PvP lobby:**
  - `Create game` (`Creating…`);
  - `Join game`;
  - `Copy` (→ `Copied`);
  - `← Back`.
- **Tinsel's PvP pad:** `N`, `W`, `Stay`, `E`, `S`. Plus `Under the hood` and `Leave game`.
- **End screen:** `Replay`, `Under the hood`, `Play again`.
- **Drawer:** `✕` (aria-label "Close").
- **Header:**
  - `Exit demo` (in demo mode);
  - the "Midnight Run" brand button (back to the title);
  - `Back to title` (fallback screen).

### Status chip labels

| Context | Labels |
| --- | --- |
| Solo board and the Wardens' PvP board | `Your move` · `Tx pending…` · `Net check: decrypting…` · `Net check: clear` · `CAUGHT` · `Proving onchain…` · `Tinsel is moving…` (PvP Wardens) · `Error` |
| Tinsel's PvP view | `Your move` · `Tx pending…` · `Wardens are moving…` · `Net check: decrypting…` · `Proving onchain…` |

### Timings, so the script can say "sped up" honestly

All of these were measured on Sepolia (`docs/sepolia-run.md`). A real game is much slower than a 3-minute cut. **Any
continuous solo or PvP round in the video must be labelled sped up or cut.**

| Wait | Measured |
| --- | --- |
| `startSolo` / `createPvP` send → receipt | ~12 s (game 15: 11.6 s) |
| `moveWardens` send → receipt | 4.3–23.6 s (S4 and S6 script runs) |
| Caught-bit public decrypt, after the receipt | 3.1–7.3 s |
| Surfaced-position decrypt (turns 3/6/9), after the receipt | 8.0–9.9 s |
| One solo turn in the UI (click "Move Wardens" → next turn ready) | 11–45 s |
| `resolve` send → receipt | ~6 s (game 15: 6.2 s) |
| Trail decrypt for the end screen (one relayer call) | 3.7–7.6 s, then the replay animates at 0.75 s per step |
| Full solo round (10 turns) | roughly 2–8 minutes (estimated from 10 × 11–45 s, plus the start and settle); a caught game is shorter |
| PvP: Tinsel's click → tx sent (encrypting the direction + input proof) | 7–15 s |
| PvP: the Wardens' click → tx sent | 1–3 s |
| PvP: one full round (Wardens' move → Tinsel's move → next Wardens' move) | 31–48 s |
| PvP: after the game ends, Tinsel's browser waits for the Wardens' `resolve` | up to 30 s, then settles itself |
| PvP: "Force Tinsel's step" becomes available | 180 s after the last action |
| PvP game 18 (3 turns, caught) | ~2 min 20 s end to end; game 14 (10 turns, with a 180 s stall) took ~12 min |

Notes for recording:
- With **MetaMask**, every tx is a popup, and Tinsel's first private view asks for one EIP-712 signature. With the
  **guest wallet**, there are no popups.
- The Playwright runs used a test-only signer bridge. **A human recording should use MetaMask or guest wallets.** The
  bridge is a script tool, not a user feature.
- Safe lines to say on camera:
  - "no address, not even the deployer, is granted access to Tinsel's position in solo";
  - "trust assumption: Zama's threshold KMS and coprocessor";
  - "Tinsel's step is a flee-biased random walk, not uniform";
  - "an illegal move silently becomes a stay".
- Do **not** say: "uniform randomness", "nobody can ever decrypt", "first", "illegal moves are rejected", "smart AI",
  "constant gas", or anything about mainnet, real money or prizes.

## Left for Jay

- Public hosting (`docs/hosting.md`) and making the repo public: only with his OK.
- Etherscan source verification: needs an API key.
- Video, X thread and form submission. The SUBMIT.md drafts from S5 still apply; the game counts are in the README.

S6_DONE
