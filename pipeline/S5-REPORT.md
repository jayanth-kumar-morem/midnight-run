# S5 report: PvP finished and verified, docs, NatSpec, private repo, hosting prep

## 1. PvP UI (finished, then verified end to end)

S3 left PvP tested on the mock contract and in demo mode only. In S5 it was played for real, first on the local node and
then on Sepolia, with a new two-browser Playwright script (`frontend/scripts/pvp.mjs`).

**Changes:**

- **Lobby:** shows the Wardens player's full address with a Copy button. Before, the wallet panel showed only a
  shortened address, so there was no way to give it to the other player.
- **Wardens' PvP view:**
  - a countdown for the fugitive's 180 s timeout, then a **"Force Tinsel's step"** button (`timeoutStep`). The UI had
    no way to call it before;
  - after the forced step, the view refreshes immediately (a second click had hit `WrongPhase`);
  - footprints and the Lantern Keeper now use `beliefAfterTurnAnyMove`, a belief over every legal move. The solo
    bot's flee model gave zero weight to cells next to a Warden, where a human Tinsel may stand. Found on Sepolia
    game 14; a regression test uses that game's real trail.
- **Fugitive view:**
  - one poll at a time;
  - a failed caught-bit decrypt is retried on the next poll (before, it was never retried);
  - the pad unlocks only after the turn's net check, with a "Net check: decrypting…" chip, and locks as soon as a move
    confirms;
  - `resolve` is retried with a fresh proof;
  - the Wardens' browser settles first: Tinsel's browser waits up to 30 s, then picks up the result or settles itself.
    On Sepolia both browsers had sent `resolve` and one reverted;
  - picks up a game settled elsewhere;
  - the start message tells the player which game number to share.
- **`chainBackend`:** `timeoutStep` is simulated and estimated against the **pending** block. Reads pinned to our last
  receipt carry an old `block.timestamp`, so the call always reverted with `TimeoutNotReached` (found on the local node).
- **`frontend/scripts/test-signer.mjs`:** the test-only EIP-1193 bridge from `screens.mjs`, now shared and
  parameterised by role (PLAYER1 or PLAYER2). Keys are still read and used only in the Node process.

**Runs** (each local run checks every replay row in both browsers and counts reverted txs on the chain):

| run | result |
| --- | --- |
| local, normal (several) | Escapes and catches (turns 3, 4 and 7), 6/6 replay checks in both browsers. After the race fix: 7, 9, 15 and 21 txs per game, **0 reverted** |
| local, `--force-timeout` | turn-1 stall, then "Force Tinsel's step" after 180 s, then caught on turn 4. Turn-2 blocked move tested |
| local, production bundle (`vite build` + `vite preview`) | a solo game and a PvP game (9 txs, 0 reverted). Relayer SDK WASM loads in the built bundle |
| **Sepolia game 14**, PLAYER1 (Tinsel) vs PLAYER2 (Wardens) | 10 turns, **Escaped**. `timeoutStep` OK; the blocked move on turn 2 was a silent stay (decrypted trail 25 → 25); surfacings on 3/6/9; `resolve` OK; "✔ Verified onchain" and 6/6 replay checks in both browsers; `verify-game.ts` → VERIFIED |

**Measured on Sepolia** (game 14, 22 txs; every hash is in `docs/sepolia-run.md`):

| call | gas |
| --- | --- |
| `createPvP` | 1,294,733 |
| PvP `moveWardens` | 404,979–415,522 |
| `moveFugitive` | 1,092,342–1,092,386, and 1,209,699–1,209,728 on surfacing turns |
| `timeoutStep` | 1,264,435 |
| `resolve` (10 handles) | 1,284,768 |

- Tinsel's click to tx sent: 10–17 s.
- Total fee: 0.0000167 ETH.
- The racing second `resolve` (58,264 gas, reverted) happened before the fix.

**Honest caveat:** game 14 ran the code from before fixes 1–3 in `docs/sepolia-run.md` (the resolve race, the pad
re-enable, PvP footprints). Those fixes were verified on the local node only, not in a second Sepolia game.

Screenshots:
- `docs/screens/10-…14-pvp-*.png` (local);
- `docs/screens/sepolia-10-…14-pvp-*.png` (game 14).

## 2. Docs, NatSpec, lint

- **README.md**, rewritten. It covers:
  - the pitch and the one-sentence insight (with the ZK caveat);
  - status;
  - how to play solo and PvP;
  - the ACL tables (solo and PvP) and the events/errors rule;
  - honest randomness (spawn uniform; step flee-biased, not uniform);
  - simulator catch rates (labelled as simulator numbers);
  - how to verify a game (end screen, onchain `checkSignatures`, `verify-game.ts`);
  - the threat model (KMS/coprocessor trust, the relayer, what observers learn, gas as a side channel, out of scope);
  - measured numbers only: Sepolia gas and latency, and mock HCU labelled as mock;
  - PvP on Sepolia;
  - run locally, tests, scripts;
  - "What we do NOT claim", covering every item of council §11.
- **ARCHITECTURE.md**, new: a diagram, the contract encoding and lifecycle, the frontend backends and hooks, real-network
  robustness, shared code, a scripts table, lint decisions and known limitations.
- **NatSpec:** every public or external function, event and public variable in `MidnightRun.sol`, `GridMasks.sol` and
  the test harness now has `@notice`/`@param`/`@return`.
  - The build uses `bytecodeHash: "none"`, so comments don't change the bytecode.
  - `sepolia-status.ts` confirms that the deployed code still matches the new artifact byte for byte, so the Sepolia
    address stays valid for this source.
- **solhint:** 101 warnings → 0 (`npm run lint` uses `--max-warnings 0`, so contracts lint failed before S5).
  - 84 were NatSpec; now fixed.
  - The three gas-hint rules (`gas-increment-by-one`, `gas-strict-inequalities`, `gas-indexed-events`) are turned off in
    `.solhint.json`. Following them would change the deployed bytecode or the event ABI. The reasons are in
    ARCHITECTURE.md.
- **New tool:** `contracts/scripts/verify-game.ts`, a read-only re-verification of any finished game. It:
  - reads the events and checks the trail handles against the view;
  - makes one relayer public decrypt;
  - checks `isCaughtProofValid` onchain, and that a forged cleartext is rejected;
  - runs the replay.

  Results on Sepolia: **game 12 VERIFIED (14 checks), game 14 VERIFIED (13 checks)**. Its log queries retry because
  the public RPC's backends can disagree on the head block (seen once).
- **New test:** `contracts/test/SharedBelief.ts`: 3 tests on the PvP belief, using game 14's real trail. Total: **39
  passing** (36 before).
- **`docs/sepolia-run.md`:** new section "S5: PvP on Sepolia (game 14)", with the issues found and the tx table.
- **Etherscan verification:** still skipped. No API key is available without Jay.

## 3. Fresh-clone check (all green)

I committed, ran `git clone` into `/tmp/mr-fresh`, and ran:

| step | result |
| --- | --- |
| `contracts`: `npm ci` | OK |
| `contracts`: `npm test` | 39 passing |
| `contracts`: `npm run lint` | solhint 0 warnings, eslint, prettier: OK |
| `npm ci --prefix frontend` | OK |
| `npm run lint --prefix frontend` | oxlint OK |
| `npm run build --prefix frontend` | `tsc -b` + vite build OK. The only output is Vite's advisory about a chunk over 500 kB |

The `/tmp/mr-fresh` copy was deleted afterwards.

## 4. Private GitHub repo

- **Secret scan, before pushing** (a throwaway Python script in `/tmp`, outside the repo and deleted afterwards; it prints only key names and file names).
  - It took the three private-key values from `../private/.env` and checked them, with and without `0x`, against every
    tracked or untracked non-ignored file (131 files) and the full `git log -p --all`.
  - It also checked for `PRIVATE_KEY=<64 hex>` and PEM patterns, and for `.env`/`.pem`/`.key` file names.
  - Result: **no hits**.
- **Created with exactly:** `export GH_TOKEN=$(gh auth token --user jayanth-kumar-morem); gh repo create jayanth-kumar-morem/midnight-run --private --source . --push`.
  No `gh auth switch`; jay-allperps was not used. `gh api user` with that token returned `jayanth-kumar-morem`.
- **Verified with `gh repo view`:** `owner: jayanth-kumar-morem`, `visibility: PRIVATE`, `isPrivate: true`, default
  branch `master`. The remote HEAD equaled local HEAD (`0567307`) after the first push.
- **Repo:** https://github.com/jayanth-kumar-morem/midnight-run (private).
- This report was committed after the repo was created. The secret scan was re-run, and the commit was pushed with the same `jayanth-kumar-morem` token, through gh's git credential helper; the remote HEAD was checked again.

## 5. Public hosting: prepared, NOT run

- `vercel.json` at the repo root, because the frontend imports `../shared`:
  - install `npm ci --prefix frontend`;
  - build `npm run build --prefix frontend`;
  - output `frontend/dist`;
  - long cache on `/assets/*`.
- No environment variables are needed: the default bundle targets Sepolia and `0xE551…4312`.
- `.vercel/` is git-ignored.
- `docs/hosting.md` has the pre-flight commands (the same build plus `vite preview`) and the exact publish commands
  for when Jay OKs: `npx vercel@latest login`, `link --yes --project midnight-run`, `deploy` (preview), then
  `deploy --prod`. It also has a takedown command and post-publish steps.
- GitHub Pages was deliberately not prepared: it needs a paid plan for a private repo, and a workflow would publish on
  every push.
- The bundle runs the relayer SDK single-threaded (no COOP/COEP headers). Every measurement was taken that way.
- **Nothing was made public.**

## 6. SUBMIT.md (`~/o1/hackathons/zama-s5/SUBMIT.md`)

- **Filled:** project name, the one-line description (rewritten for the built game; the old one said "Krampus"), the
  repo URL (private), the contract address with its Etherscan link, the Sepolia proof (`docs/sepolia-run.md` plus the
  `verify-game.ts` command) and the docs. The live demo field says "prepared, not run".
- **Rewritten as drafts:** the video script and the X thread. They described Krampus, 24 districts, 15 rounds and
  lantern probes, which contradict the SPEC and the built game. They now match: Tinsel, 8x4, 10 turns, surfacing on
  3/6/9, PvP. Each is marked DRAFT for Jay, with a reminder to check it against the not-claimed list.
- **Untouched:** the email, the X handle and the Zama X handle are still marked "confirm".

## Balances (addresses only)

| wallet | after S4 | after S5 |
| --- | --- | --- |
| DEPLOYER `0x4FA5…CcbAc` | 0.025965 ETH | 0.025965 ETH (unused in S5) |
| PLAYER1 `0x00BA…37B2` | 0.011877 ETH | 0.011867 ETH (Tinsel, game 14) |
| PLAYER2 `0x21f9…799F` | 0.012 ETH | 0.011993 ETH (Wardens, game 14) |

`nextGameId` is 15.

## Processes

Each server I started was stopped by its PID:

- the Hardhat node on 8545;
- Vite dev on 5173, in local and Sepolia modes;
- `vite preview` on 4173.

No other process was touched. Temporary files were in `/tmp/mr-*` and `/tmp/midnight-run-*`.

## Not done, or left for Jay

- Public hosting (needs Jay's OK; the commands are ready).
- Etherscan source verification (no API key).
- A second Sepolia PvP game with the post-fix code (the fixes are verified locally).
- The video, the X thread and the form submission.
- `contracts/hardhat.config.ts` still names the private env file by its absolute path, as the earlier steps required.
  That reveals a local username and folder layout, but no secret. Consider making it relative before going public.

S5_DONE
