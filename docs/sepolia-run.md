# Sepolia runs

All numbers below were measured on Sepolia (chainId 11155111) on 14 Dec 2026. Wall-clock times include RPC polling.
Decrypt latency is measured from our tx receipt until the relayer returned the cleartext and KMS proof.

## S4 summary

**Contract:** `MidnightRun` at [`0xE551396c3Af3051bBe59438d408e04E9f8534312`](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312)

| | |
|---|---|
| deployed by | DEPLOYER `0x4FA54cbbfd7F3b2eFa95D163f7656E6C18DccbAc`, via `scripts/spike-sepolia.ts` (ethers `deploy()`, not hardhat-deploy) |
| creation tx | [`0x8816556032e7fd1957253d4a4975698c26ef8306cb807c17a90bdb99dd4fee3a`](https://sepolia.etherscan.io/tx/0x8816556032e7fd1957253d4a4975698c26ef8306cb807c17a90bdb99dd4fee3a), block 12336034, 2026-12-14 12:56 UTC, deployer nonce 2 (found with `scripts/find-deploy-tx.ts`) |
| creation gas | 23,000,098 gas at 0.001250273 gwei = 0.0000288 ETH |
| bytecode | runtime code (14,448 bytes) is byte-for-byte the current `contracts/` artifact, metadata included (`scripts/sepolia-status.ts`), so it was reused instead of redeployed |
| source verification | skipped: there is no Etherscan API key in `../private/.env` or in hardhat vars, and none was created |

**Results:**

| what | result |
|---|---|
| full solo rounds by script (`e2e-sepolia.ts`, PLAYER1) | game 4: all 10 turns, 3 surfacings decrypted, **Escaped**, `resolve` verified onchain, 11-handle trail decrypted in one call, **7/7 replay checks**. Games 3 and 5: **Caught**, resolved in a resumed run after the first `resolve` failed (see Issues), 7/7 checks. |
| full solo rounds in the UI (Playwright + Chrome, PLAYER1) | games 6, 8, 9, 12 **Caught**; games 10, 13 **Escaped**. Each reached the end screen after a successful `resolve` tx (receipts below), which shows "✔ Verified onchain". In the end screens inspected (games 6, 8, 12) the browser replay showed 7/7 checks; the script did not assert this for 9, 10 and 13. |
| KMS proof onchain | `isCaughtProofValid` (real proof) is valid; a forged cleartext reverts (spike, game 2). `resolve` → `FHE.checkSignatures` succeeded 9 times (games 3, 4, 5, 6, 8, 9, 10, 12, 13). |
| decrypt latency (fresh handle, from receipt) | caught bit: 3.7–7.3 s (16 script measurements; every recorded one succeeded on the first relayer attempt); surfaced position: 8.8–9.9 s (3, from the same receipt, so this includes the caught decrypt that ran first); whole trail in one call: 5.4–7.6 s (3) |
| tx confirmation | 5–14 s per `moveWardens` (e2e wall time from send to receipt) |
| UI turn cycle | 11–45 s between consecutive `moveWardens` sends (receipt, caught decrypt, UI update, planner click) |
| gas on Sepolia | startSolo 1,179,507; moveWardens 1,453,285–1,463,832 (1,570,631–1,580,989 on surfacing turns); resolve 895,430–1,029,540 for 5–7 trail handles, 1,405,777–1,405,789 for 11 |
| gas price | 0.00086–0.00141 gwei (effective) |
| spend | PLAYER1: 0.012 → 0.011877 ETH (**0.000123 ETH for 11 games**). DEPLOYER: 0.0000288 ETH deploy, plus game 1's `startSolo`, then 0.0000048 ETH for the S4 spike run (game 2). PLAYER2 unused (0.012 ETH). |

The same calls cost much more gas on Sepolia than on the local hardhat node: `moveWardens` is 1.46M here and 0.79M on the
mock, and the deploy is 23.0M versus 3.27M. We report the measured numbers and did not dig into which network rule causes this.

**Game list** (`scripts/sepolia-status.ts`, final): 1 Active turn 0 (spike before the fix) · 2 Active turn 2 (spike, which stops after 2
turns) · 3 Caught · 4 Escaped · 5 Caught · 6 Caught · 7 Active turn 3 (UI run stopped) · 8 Caught · 9 Caught · 10 Escaped ·
11 Active turn 1 (UI run stopped) · 12 Caught · 13 Escaped. Wardens: DEPLOYER for 1–2, PLAYER1 for 3–13.

### Issues found on the real network (and what was changed)

1. **Plugin not initialised on Sepolia.** `spike-sepolia.ts` and `e2e-sepolia.ts` called `fhevm.initializeCLIApi()` only on
   localhost, so the first run failed after `startSolo` (game 1). Both scripts now always call it. `MIN_BALANCE` is 0.005 ETH.
2. **Stale reads right after a receipt.** In game 3, a `caughtHandle()` view call made right after the turn-4 receipt returned
   the turn-3 handle. Its decrypt said "not caught", though Warden 2 had landed on Tinsel at cell 29 on turn 4 (the trail
   proves it). Next, `resolve` reverted during gas estimation with `KMSInvalidSigner()`, although the same proof checked out
   a moment later (`scripts/diag-resolve.ts`: `isCaughtProofValid` valid, `resolve.staticCall` OK). The UI hit the same
   revert in game 5. Our explanation is that the public RPC load-balances across backends, and one was a block behind
   and still held the previous `caught` handle. Recovering a signer over the wrong handle gives a non-signer address, hence
   `KMSInvalidSigner`. This fits all the evidence, but we cannot see the RPC's backends to prove it. Fixes:
   - Scripts take the caught handle from the tx's own `CatchCheck` event.
   - `e2e` checks the proof with the view first, retries `resolve` up to 4 times with a fresh proof, and can resume a game from events.
   - The frontend pins every read, simulation, gas estimate and log query to a block no older than its latest receipt, passes
     the gas limit explicitly so the wallet does not re-estimate on stale state, and retries `resolve` with a fresh proof.
   - With these fixes, the UI resolved games 6, 8, 9, 10, 12 and 13 on the first try.
3. **Relayer request that never answers.** Game 7's UI stopped after the turn-3 tx (confirmed onchain): the decrypt never
   returned. Each relayer attempt in the app is now capped at 30 s and retried.
4. **RPC timeout.** Game 11's UI failed with viem's "The request took too long to respond" (default 10 s HTTP timeout) after
   `startSolo`. The app now uses a 30 s timeout with 5 retries for all its RPC calls. The final UI run (games 12 and 13) had no errors.


## S5: PvP on Sepolia (game 14, two wallets, in the UI)

Played on 14 Dec 2026 with `frontend/scripts/pvp.mjs --sepolia --force-timeout`. It ran two Chrome contexts against the
dev server: Tinsel signed as PLAYER1 and the Wardens as PLAYER2, each through the Node-side test signer (the keys never
reached the pages). The Wardens followed "Ask the Lantern Keeper" every turn.

| what | result |
|---|---|
| game | 14: `createPvP` by PLAYER1 for Wardens PLAYER2; 10 turns; **Escaped** |
| timeout | Tinsel deliberately skipped turn 1. After 180 s the Wardens pressed "Force Tinsel's step" and `timeoutStep` succeeded (Tinsel took the bot step 24 → 25) |
| blocked move | On turn 2 Tinsel pressed N toward a Warden (cell 17). The decrypted trail shows a silent stay (25 → 25). Its gas (1,092,342) is inside the range of the legal moves (1,092,342–1,092,386) |
| private view | Tinsel's browser user-decrypted every new position handle with an EIP-712 signature (relayer `userDecrypt`); the Wardens' browser never did |
| surfacings | turns 3, 6 and 9 decrypted publicly in the Wardens' browser |
| settle | `resolve` (10 trail handles) succeeded; both browsers show "✔ Verified onchain"; the replay checks passed in both (6/6, PvP has no flee-rule check) |
| independent check | `GAME_ID=14 npx hardhat run scripts/verify-game.ts --network sepolia` → `VERIFIED: every check passed`; trail `[24, 25, 25, 24, 16, 24, 16, 24, 25, 24]` |
| latency | Tinsel's click to tx sent: 10–17 s (encrypting the direction, input proof, simulation, gas estimate; 8 moves). Whole game 711 s including the deliberate 180 s stall |
| gas | `createPvP` 1,294,733 · PvP `moveWardens` 404,979–415,522 · `moveFugitive` 1,092,342–1,092,386 (1,209,699–1,209,728 on surfacing turns) · `timeoutStep` 1,264,435 · `resolve` 1,284,768 |
| spend | 22 txs, 0.0000167 ETH in total, at 0.00087–0.00105 gwei |

Issues found in this run and fixed afterwards. The fixes were verified on the local node only; game 14 itself ran the
code from before the fixes.

1. **Both browsers sent `resolve`.** Both noticed the end at the same time. Both simulations passed, and the second tx
   reverted onchain (58,264 gas). Tinsel's browser now waits up to 30 s for the Wardens' browser to settle, then picks up
   the result or settles itself. The local runs after the fix had 0 reverted txs.
2. **Tinsel's pad re-enabled for a moment after a move.** The refresh after the move was skipped while a poll was
   running. The script clicked once more on turn 5; that call failed in simulation, so no tx was sent. The pad now locks
   as soon as the move confirms.
3. **PvP footprints used the solo bot's flee model.** That model gives no weight to cells next to a Warden, where a
   human Tinsel may stand. This is why the Keeper held [17,29,23] while Tinsel sat on 16/24, next to the Warden on 17.
   The Wardens' PvP view now uses a belief over every legal move (`beliefAfterTurnAnyMove`), with a regression test on
   this game's real trail.
4. Found on the local node before this run: "Force Tinsel's step" was simulated at our pinned block, whose old
   timestamp made it revert with `TimeoutNotReached`. `timeoutStep` is now simulated against the pending block. This
   run confirms it works on Sepolia.

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| createPvP | [0x7ba4e464…](https://sepolia.etherscan.io/tx/0x7ba4e464ca509945e3f484bfc32769c52891526555c2fe0b9814634951117915) | ok | 1294733 | 0.001026498 | 12336641 |
| moveWardens [9,12,14] | [0xc83bef5d…](https://sepolia.etherscan.io/tx/0xc83bef5d82cec9dd531364b2dd41037e6950131e0593ed5ef7004b595c3b5aeb) | ok | 415518 | 0.001015268 | 12336642 |
| timeoutStep | [0xeaa14f0f…](https://sepolia.etherscan.io/tx/0xeaa14f0faac16838bca1abce55fec1da51055a38c7069fe95d65685daf4afd19) | ok | 1264435 | 0.001001393 | 12336656 |
| moveWardens [17,20,22] | [0xc3ac35dd…](https://sepolia.etherscan.io/tx/0xc3ac35ddf14f28e452dbb460ba4afb3d41dfc4f8a296e7de8851b456f7b4098a) | ok | 415518 | 0.001046028 | 12336658 |
| moveFugitive | [0x09965171…](https://sepolia.etherscan.io/tx/0x099651716c0d5e85ac31895bc357329044289a04ca2663fd12b38f640b56110f) | ok | 1092342 | 0.001001172 | 12336661 |
| moveWardens [18,28,22] | [0x90328a43…](https://sepolia.etherscan.io/tx/0x90328a4358993d1f89792cf867b2e567b74f3e0b1c9b97822c0a7a16b105c9fb) | ok | 415341 | 0.000889231 | 12336663 |
| moveFugitive | [0x38e3b228…](https://sepolia.etherscan.io/tx/0x38e3b228182fd26886269ca0db75984595ea9ceef8f699ec12f28e63d45dc701) | ok | 1209699 | 0.000952042 | 12336666 |
| moveWardens [17,29,23] | [0xb11164c9…](https://sepolia.etherscan.io/tx/0xb11164c9283f66e9233e0199319c080583fd625cc7295d9a111cfe1f65cb6bc3) | ok | 415522 | 0.000956934 | 12336668 |
| moveFugitive | [0x1bbc14f9…](https://sepolia.etherscan.io/tx/0x1bbc14f9bde3d1facc5dae61a042d7d063928a5c96ab5c80029ed576899016eb) | ok | 1092386 | 0.000983726 | 12336670 |
| moveWardens [17,29,23] | [0xd2fdf8fe…](https://sepolia.etherscan.io/tx/0xd2fdf8fea21e47305c19b2dbe92e2feb0f9c4f5dca586211f9bec6aef80da110) | ok | 404979 | 0.000966263 | 12336671 |
| moveFugitive | [0x2829dca9…](https://sepolia.etherscan.io/tx/0x2829dca9bf7e67f2ffe250129c472438b3748179fc967c2746f32fef02f35fd0) | ok | 1092362 | 0.001041993 | 12336673 |
| moveWardens [17,29,23] | [0x9a68ed14…](https://sepolia.etherscan.io/tx/0x9a68ed146775a6930069b2527f07044555b89402c5e0c3ce3adf5babc4a9f7fc) | ok | 404979 | 0.001003172 | 12336674 |
| moveFugitive | [0x3e86f032…](https://sepolia.etherscan.io/tx/0x3e86f0322dbd2e5453ce7eb5fcec5c12c8fa75d3c88d97362edda09ef954f11c) | ok | 1209728 | 0.001004719 | 12336676 |
| moveWardens [17,29,23] | [0x06dd98fb…](https://sepolia.etherscan.io/tx/0x06dd98fb3d9eebdf6739398b951c25915bad5b9edc141fc6bf8cb38fcf84e321) | ok | 404979 | 0.001026913 | 12336677 |
| moveFugitive | [0x9aef1392…](https://sepolia.etherscan.io/tx/0x9aef139289d1252389a4f5071b4883adac90684c160cd1548f84d106d37b0c31) | ok | 1092366 | 0.000998673 | 12336679 |
| moveWardens [16,29,23] | [0x6602d9a3…](https://sepolia.etherscan.io/tx/0x6602d9a3da1fad6e223c8aba5d74ff4d0110cf8e5609e93d0be998859bb06129) | ok | 415160 | 0.001046555 | 12336682 |
| moveFugitive | [0x7c292125…](https://sepolia.etherscan.io/tx/0x7c2921255002c5b199eda86a17860c0fabc826f56ac64ba2f96a166d48033c3f) | ok | 1092350 | 0.000871325 | 12336685 |
| moveWardens [17,29,23] | [0x7caefbfa…](https://sepolia.etherscan.io/tx/0x7caefbfa83c0e4eb9450150ccbb64d163b645652d443e1aba40cb44422bd15e5) | ok | 415160 | 0.000940591 | 12336686 |
| moveFugitive | [0x11655838…](https://sepolia.etherscan.io/tx/0x116558384c4eddb3b8b98ef8644e497bb6ef0ca81628882f68b444a3281d3360) | ok | 1209708 | 0.000890437 | 12336689 |
| moveWardens [9,29,23] | [0xe7b349f7…](https://sepolia.etherscan.io/tx/0xe7b349f7b42cf473571b2d4c72d962e79b98e81943ae35d15075234018d273e1) | ok | 414939 | 0.000940305 | 12336690 |
| resolve | [0x380c660a…](https://sepolia.etherscan.io/tx/0x380c660aea42542158d1ea901e586cc9a3c417c2fc40a0693966006fb34ffdc4) | ok | 1284768 | 0.00093719 | 12336691 |
| resolve | [0x0c28dab0…](https://sepolia.etherscan.io/tx/0x0c28dab03a2aa320d6a606f79be06a310317fce57f2a0926cd5234f20a5c91e7) | reverted | 58264 | 0.00093719 | 12336691 |
total fee: 0.000016699453243943 ETH

## S6: final checks on the live contract (games 15–18), 14 Dec 2026

The contract is unchanged: `sepolia-status.ts` still shows its runtime code byte-for-byte equal to the repo's artifact.

| game | how | result |
|---|---|---|
| 15 | `e2e-sepolia.ts`, solo, PLAYER1 | **Caught** on turn 5. `resolve` succeeded on the first try; 7/7 replay checks; `verify-game.ts` VERIFIED. Its tx table is in "e2e solo round (2026-12-14T15:33…)" at the end of this file |
| 16 | `pvp.mjs --sepolia`, PLAYER1 Tinsel vs PLAYER2 Wardens | **Caught** on turn 6; 13 txs, **0 reverted**, a single `resolve` (the S5 double-resolve fix holds). Tinsel's end screen OK. **The Wardens' end screen failed to load the trail** (see issue 1). `verify-game.ts` VERIFIED |
| 17 | same, after the fix for issue 1 | **Caught** on turn 5; 11 txs, **0 reverted**; both end screens OK, 6/6 replay checks in each. Tinsel's pad was still live after the catch (issue 2): the script clicked twice, and both calls failed in simulation, so no tx was sent. `verify-game.ts` VERIFIED |
| 18 | same, **final code** (after the fix for issue 2) | **Caught** on turn 3; 7 txs, **0 reverted**; turn-2 blocked move = silent stay (trail `[17, 25, 25]`); both end screens OK, 6/6 replay checks in each; no UI errors. `verify-game.ts` VERIFIED |

Issues found and fixed in S6. Both were verified on the local node first, then on Sepolia in the game that followed:

1. **The joining player's end screen could not load the trail** ("Invalid parameters were provided to the RPC method").
   The Wardens' browser did not create the game, so it did not know its start block. It queried `WardensMoved` and
   `Surfaced` over a 45,000-block range. Public RPC backends differ in the `getLogs` range they accept, and they can lag
   behind the head; game 14's identical query had happened to pass. The fix:
   - the start block is now found by walking back in 5,000-block windows (`GameStarted`), then cached;
   - every event query is split into 5,000-block windows;
   - the end screen retries its load 4 times;
   - a caught game whose replay is missing no longer shows the escape subtitle.
2. **Tinsel's pad unlocked after a catch.** The pad unlocked as soon as the turn's caught bit was decrypted, even when
   it said caught. It now unlocks only on "missed". Once caught, or out of turns, it stays locked with "Proving
   onchain…" until `resolve`. `pvp.mjs` now fails if the pad is live after the catch message.

PvP timings (games 16–17, from the UI log):

- Tinsel's click to tx sent: 7–15 s (encrypting the direction and the input proof);
- the Wardens' click to tx sent: 1–3 s;
- one full PvP round, from one Wardens' move to the next: 31–48 s.

Screenshots `docs/screens/sepolia-10…13-pvp-*.png` are now from game 18. `sepolia-14-pvp-wardens-timeout.png` is still
from game 14.

### Game 16 (PvP)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| createPvP | [0x6e82986b…](https://sepolia.etherscan.io/tx/0x6e82986b446687e94899f24caa63dfe94b89784a55066401575261f9c9e0b8f8) | ok | 1294737 | 0.000855705 | 12336792 |
| moveWardens [9,12,14] | [0xfe96ea4e…](https://sepolia.etherscan.io/tx/0xfe96ea4e82c0ead3212feb0ce09e8af40536b2b5a9c86ebbacc2d08411bdbdd5) | ok | 415522 | 0.000908745 | 12336793 |
| moveFugitive | [0xa33d358a…](https://sepolia.etherscan.io/tx/0xa33d358a15580c9e7c2da939edb139588de695669f797f167978091d8ca3eb47) | ok | 1092374 | 0.000984306 | 12336795 |
| moveWardens [17,20,22] | [0x67e9a54b…](https://sepolia.etherscan.io/tx/0x67e9a54bcee53a40b06b1a53e0d5056d5437d0dae7ef9d07c1237edc05501baf) | ok | 415522 | 0.000976836 | 12336796 |
| moveFugitive | [0xd2749de2…](https://sepolia.etherscan.io/tx/0xd2749de25fc3c1b365ef5fbbca596cad61aa16720ea7cc0ca73ff8469dde3953) | ok | 1092390 | 0.000969798 | 12336798 |
| moveWardens [25,19,30] | [0xbf2f54cb…](https://sepolia.etherscan.io/tx/0xbf2f54cb5b772207c02807da6db74bbcceacaa464db704c21272561dde36d87b) | ok | 415522 | 0.000972796 | 12336799 |
| moveFugitive | [0x5b257d00…](https://sepolia.etherscan.io/tx/0x5b257d00276cdf868153c71ff94c4c8ed133015d6c3939b5fa4a29f019b08f24) | ok | 1209707 | 0.000982659 | 12336802 |
| moveWardens [26,20,29] | [0x6b72fba2…](https://sepolia.etherscan.io/tx/0x6b72fba2334fbbdfd906df125daf36ba8a3685c71ed3efc0fb3c61b0bad46aaa) | ok | 415518 | 0.00096095 | 12336803 |
| moveFugitive | [0x4e557e21…](https://sepolia.etherscan.io/tx/0x4e557e2131776206919e2621034db862f6fb51c96b2fc7e281a576ea35b500e9) | ok | 1092386 | 0.000992228 | 12336805 |
| moveWardens [27,19,21] | [0x0f319632…](https://sepolia.etherscan.io/tx/0x0f319632a89e94ec5234d036884d9306a78461e43047704546afcd93fe94f5e7) | ok | 415522 | 0.000980658 | 12336806 |
| moveFugitive | [0x69760ee1…](https://sepolia.etherscan.io/tx/0x69760ee1bc0e1f244e05862ad58677c63c8fe09d063901107ba61ea6a8d73c37) | ok | 1092390 | 0.000975497 | 12336808 |
| moveWardens [28,11,22] | [0x25e5e688…](https://sepolia.etherscan.io/tx/0x25e5e68892dea994a8168496c31e9e1dd17a2e6744695afeca33739e61c7daff) | ok | 415518 | 0.000955345 | 12336809 |
| resolve | [0x6e8a0d92…](https://sepolia.etherscan.io/tx/0x6e8a0d92aa5fa59b9e7a243b823ef9d577091a3faef4753c89b4c336b9c7a749) | ok | 1016415 | 0.00096007 | 12336810 |
total fee: 0.00000994807757513 ETH

### Game 17 (PvP)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| createPvP | [0x406405f4…](https://sepolia.etherscan.io/tx/0x406405f4d5622c4ae53e9d3caa4ebe0a6ed1b73ec39cab6f7aef904ef5d04b47) | ok | 1294733 | 0.000856302 | 12336874 |
| moveWardens [9,12,14] | [0x0bec292c…](https://sepolia.etherscan.io/tx/0x0bec292cae12ab0cefb08e009817ac65c22b395fe54c40f893af52bc835ad646) | ok | 415518 | 0.000897805 | 12336875 |
| moveFugitive | [0xf2b71e92…](https://sepolia.etherscan.io/tx/0xf2b71e92951621f958142ac3bf37729a337d4cf800e708102cb8dd0af160307a) | ok | 1092386 | 0.000989026 | 12336877 |
| moveWardens [17,20,22] | [0x9018cb5e…](https://sepolia.etherscan.io/tx/0x9018cb5e1e49f93d7c413741838e6cb51e69f40a79676f7dac778d06af86bb48) | ok | 415518 | 0.001016994 | 12336878 |
| moveFugitive | [0xcb741f7b…](https://sepolia.etherscan.io/tx/0xcb741f7b9e9f93a0895bdee650137c0e711ff96fb90b5fa7973329180c3140e6) | ok | 1092378 | 0.000949681 | 12336880 |
| moveWardens [25,19,30] | [0x0cb0e4e0…](https://sepolia.etherscan.io/tx/0x0cb0e4e0ee66a4c8443cef1617036edd0aad75a54be0c9852ac07a4edf6c8229) | ok | 415518 | 0.001031985 | 12336881 |
| moveFugitive | [0xdf0eeecb…](https://sepolia.etherscan.io/tx/0xdf0eeecb380594b960860334fc077a9f9abff52f1bc89c9dcd69d56cd72afa6d) | ok | 1209683 | 0.00096046 | 12336883 |
| moveWardens [26,20,29] | [0xffc3e968…](https://sepolia.etherscan.io/tx/0xffc3e968f61118af48a1e77fedc2945f1b8f893cb82bf2f0a23371f0b1b8bfb7) | ok | 415518 | 0.000999136 | 12336884 |
| moveFugitive | [0x8532658a…](https://sepolia.etherscan.io/tx/0x8532658a8c335c0a7056d49858eb32186864a4730da263606e05520058310ae4) | ok | 1092366 | 0.001075273 | 12336886 |
| moveWardens [27,19,28] | [0x35543477…](https://sepolia.etherscan.io/tx/0x35543477ec4b7ba41b0caa19e8077e4d92c7cf97e4a7b7253e0a366c1b7511cd) | ok | 415518 | 0.001042596 | 12336887 |
| resolve | [0x1e2e236d…](https://sepolia.etherscan.io/tx/0x1e2e236d5223ababd3548d09037ebc632f21844a70ed4563395e357a5c6fd749) | ok | 895454 | 0.000995722 | 12336888 |
total fee: 0.000008527376483994 ETH

### Game 18 (PvP, final code)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| createPvP | [0x32b5ebb2…](https://sepolia.etherscan.io/tx/0x32b5ebb2d4b47ed78a0dec2416c4f90babc1b52be1103002c4d7c615b5d12118) | ok | 1294733 | 0.00093737 | 12336913 |
| moveWardens [9,12,14] | [0xe9674f89…](https://sepolia.etherscan.io/tx/0xe9674f8981858fbedf1fabda642eb85926527fba74c0b71f75bba73fb331f593) | ok | 415518 | 0.000845337 | 12336915 |
| moveFugitive | [0xc95b0f27…](https://sepolia.etherscan.io/tx/0xc95b0f2776693127aee039d67dedc80d60d785c8b665b8bdb95c906da7d42372) | ok | 1092378 | 0.000922855 | 12336917 |
| moveWardens [17,20,22] | [0x146aa809…](https://sepolia.etherscan.io/tx/0x146aa809e0f26d68a07a1c034c3ad7e1051b0276b34cb58ca05045c35f77c343) | ok | 415518 | 0.00096236 | 12336918 |
| moveFugitive | [0xfa01118f…](https://sepolia.etherscan.io/tx/0xfa01118f6e7d87563adb72beb2e9f99df4f91c4c78123255bf9b082e95a05911) | ok | 1092386 | 0.000831659 | 12336920 |
| moveWardens [25,19,30] | [0x22997ba4…](https://sepolia.etherscan.io/tx/0x22997ba46eb151d7acab6a4267fb4c61855b6851670f71811c064bd6a871a38e) | ok | 415518 | 0.000878 | 12336921 |
| resolve | [0x21c17a26…](https://sepolia.etherscan.io/tx/0x21c17a265c312887450a4168f61ec4831a47f031a023ceea4ef3cb1fd58001b1) | ok | 761358 | 0.000916205 | 12336922 |
total fee: 0.00000494375847221 ETH

## Earlier status (S1/S2): NEEDS_FUNDING

At S1 and S2 all three wallets held 0 Sepolia ETH, so nothing was sent. Dry-run numbers on the local FHEVM mock are in
`pipeline/S1-REPORT.md` and `pipeline/S2-REPORT.md`. The wallets were funded before S4 (funding txs
[`0x21444866…`](https://sepolia.etherscan.io/tx/0x21444866e775bfa920bb64cf49f5cecf0822970ed95c3acb2c6df12d0cb605be) and
[`0xfa051748…`](https://sepolia.etherscan.io/tx/0xfa051748bef3e26261ec9a4716fcac65d8c8959f290074f2da685b794e7b61fb)).

## Read-only relayer check (no funds needed): `scripts/relayer-check.ts`, 14 Dec 2026

This check confirms that the deprecated `@zama-fhe/relayer-sdk` still works against the testnet relayer
(`https://relayer.testnet.zama.org`):

| check | result |
|---|---|
| handle | `0x85ba892b…aa36a70500`, made publicly decryptable by an unrelated contract (`0x2132C2e0…d906`, Sepolia block 12335647, found via ACL `AllowedForDecryption` logs) |
| `createInstance({...SepoliaConfig, network: rpc})`, relayer-sdk 0.4.1 | OK, 6,568 ms |
| `publicDecrypt([handle])`, 0.4.1 | OK, 3,762 ms; keys `clearValues, abiEncodedClearValues, decryptionProof`; proof 456 bytes |
| same, with 0.4.5 (the frontend's version) | OK, init 7,842 ms, decrypt 2,865 ms, same cleartext; logs a "`createInstance` is deprecated" warning |
| Sepolia `KMSVerifier.verifyDecryptionEIP712KMSSignatures(handles, abiEncodedClearValues, proof)` (eth_call) | `true` |
| same, with a tampered cleartext | reverted |

These are single measurements of decrypting an already-computed handle. Latency for a fresh handle (after our own tx)
is measured below (5–10 s).

## Spike run, game 2 (2026-12-14T13:24:10Z, DEPLOYER, `spike-sepolia.ts`)

- Network: Sepolia (chainId 11155111)
- Contract: [0xE551396c3Af3051bBe59438d408e04E9f8534312](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312)
- relayer SDK: @zama-fhe/relayer-sdk (legacy) against https://relayer.testnet.zama.org

| step | tx | gas | wall ms | note |
|---|---|---|---|---|
| reuse deployment |  |  |  | 0xE551396c3Af3051bBe59438d408e04E9f8534312 |
| startSolo (game 2) | [0x72d7c2e7…](https://sepolia.etherscan.io/tx/0x72d7c2e787cf408cc8dcab6941f5759495b231addeb59713847b51b43f86a9c4) | 1179511 | 24467 |  |
| moveWardens turn 1 -> [9,12,14] | [0xa37e0d16…](https://sepolia.etherscan.io/tx/0xa37e0d1698109cf82e93b3cddb8d40262782dce61f9f0c42e8a4378da606ed68) | 1463832 | 12297 |  |
| moveWardens turn 2 -> [17,20,22] | [0xf247c1ee…](https://sepolia.etherscan.io/tx/0xf247c1ee7affc68144bebb135055b0bdfa0c33fce982b5f409ca689f053ab809) | 1463832 | 12036 |  |
| relayer publicDecrypt(caught) |  |  | 5968 | caught=false; 1 attempt(s); latency measured from turn-2 receipt |
| isCaughtProofValid(real proof) |  |  |  | valid=true caught=false |
| isCaughtProofValid(forged cleartext) |  |  |  | valid=reverted |

## e2e, game 3: turns 1–5 and the failed first resolve (2026-12-14T13:2xZ, console log; the script exited before writing)

| step | tx | gas | note |
|---|---|---|---|
| startSolo -> game 3 (PLAYER1) | [0x72b3f1e3…](https://sepolia.etherscan.io/tx/0x72b3f1e35797730c7ad28f2ef1e88995574fff35988ab49277e1a13167c91429) |  |  |
| turn 1: moveWardens [9,12,14] | [0x00e07b42…](https://sepolia.etherscan.io/tx/0x00e07b42bbe6fc51c13caf62e7ffd56aae2bcc76bd693a0f846a1b7d2ba79e8b) | 1463832 | decrypt caught 6,829 ms: false |
| turn 2: moveWardens [17,20,22] | [0x8e585d90…](https://sepolia.etherscan.io/tx/0x8e585d9028174f75bbc5047de26f5f91d66746c06eff1c9ac2adae8f40c6ebac) | 1463828 | decrypt caught 6,550 ms: false |
| turn 3: moveWardens [18,28,22] (surfacing) | [0x094e0b9b…](https://sepolia.etherscan.io/tx/0x094e0b9bb861af4a6c19151c32a4764bfebc1e9f0bea40c59ec9e0bd9a5eb9d8) | 1580972 | decrypt caught 4,856 ms: false |
| turn 4: moveWardens [18,29,22] | [0x617834cf…](https://sepolia.etherscan.io/tx/0x617834cf0c1fb6edfb755791d4b2a93352c2ebd42c6b8889eef295cfd37d3a4b) | 1463466 | decrypt 3,857 ms: **false, but wrong**. A `caughtHandle()` view read right after the receipt returned the turn-3 handle (stale RPC backend). The trail shows the catch happened on this turn. |
| turn 5: moveWardens [18,29,22] | [0xa2437d3a…](https://sepolia.etherscan.io/tx/0xa2437d3a89962fe3dba831f20d2466f503d2975bba89b68c2ed49581d34c2742) | 1453289 | decrypt caught 3,651 ms: true |
| resolve (attempt 1) |  |  | **not sent**: gas estimation reverted with `KMSInvalidSigner()` from `FHE.checkSignatures`. Resolved later from a fresh proof (next section). |

## e2e, game 3 resumed and resolved (2026-12-14T13:29:39Z)

Turns 1–5 of game 3 are in the next section. The first `resolve` attempt failed; this run resumed the game from events and resolved it.

- Contract: [0xE551396c3Af3051bBe59438d408e04E9f8534312](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312), game 3, outcome **Caught**, played by PLAYER1 (0x00BA2C91B4fe8973C0f884b096ca53Fb2a7937B2)
- Spend: 0.000001265056224897 ETH from PLAYER1 for the whole round
- Relayer: @zama-fhe/relayer-sdk against https://relayer.testnet.zama.org; decrypt latency measured from the tx receipt
- Replay: ✔ spawn in rows 2-3; ✔ every step is a stay or an orthogonal neighbour; ✔ never steps onto a Warden; ✔ frozen after capture; ✔ surfaced cells match the trail; ✔ outcome matches the first Warden landing; ✔ solo flee rule (safe step if one exists, else stay)

| step | tx | gas | gas price (gwei) | wall ms | note |
|---|---|---|---|---|---|
| reuse deployment |  |  |  |  | 0xE551396c3Af3051bBe59438d408e04E9f8534312 |
| resume game 3 at turn 5 |  |  |  | 2833 | rebuilt 5 moves, 1 surfacing(s) from events; caught=true |
| resolve (checkSignatures) by PLAYER1 | [0x29f0f119…](https://sepolia.etherscan.io/tx/0x29f0f11924564e213fda2fcbae7d80a12f1271989c552ad6c5dc70c085eb2913) | 1016427 | 0.001244611 | 33372 | Caught |
| decrypt trail (6 handles, 1 call) |  |  |  | 5497 | [21,29,29,29,29,29] |
| off-chain trail replay |  |  |  |  | all checks pass (7 checks) |

## e2e, game 4: full 10-turn round (2026-12-14T13:33:44Z)

- Contract: [0xE551396c3Af3051bBe59438d408e04E9f8534312](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312), game 4, outcome **Escaped**, played by PLAYER1 (0x00BA2C91B4fe8973C0f884b096ca53Fb2a7937B2)
- Spend: 0.000021364404565656 ETH from PLAYER1 for the whole round
- Relayer: @zama-fhe/relayer-sdk against https://relayer.testnet.zama.org; decrypt latency measured from the tx receipt
- Replay: ✔ spawn in rows 2-3; ✔ every step is a stay or an orthogonal neighbour; ✔ never steps onto a Warden; ✔ frozen after capture; ✔ surfaced cells match the trail; ✔ outcome matches the first Warden landing; ✔ solo flee rule (safe step if one exists, else stay)

| step | tx | gas | gas price (gwei) | wall ms | note |
|---|---|---|---|---|---|
| reuse deployment |  |  |  |  | 0xE551396c3Af3051bBe59438d408e04E9f8534312 |
| startSolo -> game 4 (PLAYER1) | [0x05d82fa3…](https://sepolia.etherscan.io/tx/0x05d82fa3a8ddeecfd640d57869e19b77184e0856fd41130528320a28ccf68f0e) | 1179507 | 0.00108101 | 5825 |  |
| turn 1: moveWardens [9,12,14] | [0x113255d6…](https://sepolia.etherscan.io/tx/0x113255d67fbe245a087333ad534d242702e2902fcf5017a005083a37dc6e11c9) | 1463832 | 0.001359023 | 10519 |  |
| turn 1: decrypt caught |  |  |  | 5704 | caught=false (1 tries) |
| turn 2: moveWardens [17,20,22] | [0x22697569…](https://sepolia.etherscan.io/tx/0x226975698bbea8015c736f812b82905f71b05e9d8ae03bf49222116590765499) | 1463832 | 0.001219682 | 7336 |  |
| turn 2: decrypt caught |  |  |  | 6556 | caught=false (1 tries) |
| turn 3: moveWardens [18,28,22] | [0x959616ff…](https://sepolia.etherscan.io/tx/0x959616ff11d2eaea4ce7f84519990f019f9514825e44a072621feaa6815160ba) | 1580972 | 0.001274021 | 5159 |  |
| turn 3: decrypt caught |  |  |  | 6143 | caught=false (1 tries) |
| turn 3: decrypt surfaced pos |  |  |  | 9219 | Tinsel seen at cell 16 |
| turn 4: moveWardens [17,28,22] | [0x3e3efef2…](https://sepolia.etherscan.io/tx/0x3e3efef29337096b564078a2f12a1a88666c381b2b22c1571835bcba2407ec72) | 1463470 | 0.001188408 | 14420 |  |
| turn 4: decrypt caught |  |  |  | 5548 | caught=false (1 tries) |
| turn 5: moveWardens [16,28,22] | [0xfc18d80b…](https://sepolia.etherscan.io/tx/0xfc18d80bf99c3cee93db8f884c6921e4d572534316fb653b9dcc5641dd22a46a) | 1463470 | 0.001172134 | 5632 |  |
| turn 5: decrypt caught |  |  |  | 6004 | caught=false (1 tries) |
| turn 6: moveWardens [17,28,22] | [0x323001a9…](https://sepolia.etherscan.io/tx/0x323001a9ff85854574d343474b4e3dde778932477941c94842ec9f9dbbe52c42) | 1580804 | 0.001167861 | 7148 |  |
| turn 6: decrypt caught |  |  |  | 6374 | caught=false (1 tries) |
| turn 6: decrypt surfaced pos |  |  |  | 9874 | Tinsel seen at cell 24 |
| turn 7: moveWardens [17,28,22] | [0xa24a1b33…](https://sepolia.etherscan.io/tx/0xa24a1b33e26a08402dafea6a07f5af06e122ebb68aa8214506b1184cdcddea32) | 1453289 | 0.00115843 | 13305 |  |
| turn 7: decrypt caught |  |  |  | 6019 | caught=false (1 tries) |
| turn 8: moveWardens [17,28,22] | [0x5b76d834…](https://sepolia.etherscan.io/tx/0x5b76d8347d5010ebfd0dc17e906848431e7ba5a2d8fd576befed5529c5e00171) | 1453285 | 0.001165321 | 5817 |  |
| turn 8: decrypt caught |  |  |  | 7268 | caught=false (1 tries) |
| turn 9: moveWardens [17,28,22] | [0xa9bca671…](https://sepolia.etherscan.io/tx/0xa9bca671ea3c41a938e64656244f3a19b7686b3c93887652af9b1ec3f4361e05) | 1570631 | 0.001220502 | 5991 |  |
| turn 9: decrypt caught |  |  |  | 5837 | caught=false (1 tries) |
| turn 9: decrypt surfaced pos |  |  |  | 8791 | Tinsel seen at cell 24 |
| turn 10: moveWardens [17,28,22] | [0xdbf68cca…](https://sepolia.etherscan.io/tx/0xdbf68cca669568b4158c69476493097659d7f9dd54f9b7e4c389db85aca0631a) | 1453289 | 0.001382613 | 14240 |  |
| turn 10: decrypt caught |  |  |  | 5365 | caught=false (1 tries) |
| resolve (checkSignatures) by PLAYER1 | [0x8f7a5075…](https://sepolia.etherscan.io/tx/0x8f7a5075f55e649125dd7bc21e29a5739e6817304b371b44f7932b372baa8e67) | 1405777 | 0.001206628 | 8101 | Escaped |
| decrypt trail (11 handles, 1 call) |  |  |  | 5434 | [17,16,24,16,24,25,24,24,24,24,24] |
| off-chain trail replay |  |  |  |  | all checks pass (7 checks) |

## e2e, game 5 resumed and resolved (2026-12-14T13:43:09Z)

Game 5 was the first UI run. The UI's `resolve` failed the same way as game 3's (see Issues); this run resumed it and resolved it.

- Contract: [0xE551396c3Af3051bBe59438d408e04E9f8534312](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312), game 5, outcome **Caught**, played by PLAYER1 (0x00BA2C91B4fe8973C0f884b096ca53Fb2a7937B2)
- Spend: 0.000001243674666525 ETH from PLAYER1 for the whole round
- Relayer: @zama-fhe/relayer-sdk against https://relayer.testnet.zama.org; decrypt latency measured from the tx receipt
- Replay: ✔ spawn in rows 2-3; ✔ every step is a stay or an orthogonal neighbour; ✔ never steps onto a Warden; ✔ frozen after capture; ✔ surfaced cells match the trail; ✔ outcome matches the first Warden landing; ✔ solo flee rule (safe step if one exists, else stay)

| step | tx | gas | gas price (gwei) | wall ms | note |
|---|---|---|---|---|---|
| reuse deployment |  |  |  |  | 0xE551396c3Af3051bBe59438d408e04E9f8534312 |
| resume game 5 at turn 5 |  |  |  | 2734 | rebuilt 5 moves, 1 surfacing(s) from events; caught=true |
| resolve (checkSignatures) by PLAYER1 | [0xf91f20c2…](https://sepolia.etherscan.io/tx/0xf91f20c2cdf41dc5d58782a691bc9321fd039a5896834e6d79605a5d1e92e2e9) | 1016427 | 0.001223575 | 6811 | Caught |
| decrypt trail (6 handles, 1 call) |  |  |  | 7598 | [31,30,31,31,31,31] |
| off-chain trail replay |  |  |  |  | all checks pass (7 checks) |

## UI runs: the app in Chrome, driven by Playwright, PLAYER1 through the test signer bridge

`frontend/scripts/screens.mjs --sepolia` plays solo games in the real frontend (`npm run dev`, default Sepolia config).
It drives "Ask the Lantern Keeper", then "Move Wardens". The page's `window.ethereum` is a test-only bridge to the Node process,
which holds PLAYER1's key (read from `../private/.env`) and signs there. The page sees only the address, tx hashes and
signatures. Receipts below come from `scripts/tx-receipts.ts`.

### Games 12 and 13 (final solo UI run; the solo `sepolia-0*.png` screenshots come from these)

Game 12 was caught on turn 4: title, wallet, surfacing, caught, replay and drawer shots. It took 116 s from `startSolo` sent to `resolve` sent.
Game 13 escaped after 10 turns: mid-game and mobile shots. It took 193 s from `startSolo` sent to `resolve` sent.

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| startSolo | [0xb3e2f7e4…](https://sepolia.etherscan.io/tx/0xb3e2f7e44348b467febfde1a7a06b90633fc46cffb4343a664b2700016be6f2a) | ok | 1179507 | 0.001033201 | 12336434 |
| moveWardens [9,12,14] | [0x63188232…](https://sepolia.etherscan.io/tx/0x631882327bfb80d5f9bfbdbd41cd8948db4432a4d510bbea463739842482a100) | ok | 1463828 | 0.001048209 | 12336436 |
| moveWardens [17,20,22] | [0xc41bf7ed…](https://sepolia.etherscan.io/tx/0xc41bf7ed26197fb29ad2d9c95a90dc1a35e28664df77c4842fad558f18181d9d) | ok | 1463832 | 0.001014039 | 12336438 |
| moveWardens [18,28,22] | [0x829f3496…](https://sepolia.etherscan.io/tx/0x829f349608ff60fa25a154b4795de9c1fb158176b151a66fbe0c6d651b6dc87c) | ok | 1580968 | 0.001013703 | 12336439 |
| moveWardens [18,29,22] | [0x7d42ff8e…](https://sepolia.etherscan.io/tx/0x7d42ff8e3b62db04f3bd4bccb7a7cc1b371d85fd5cd65c7fe7ee98ff3685ddb3) | ok | 1463466 | 0.000894497 | 12336442 |
| resolve | [0x1d352fbe…](https://sepolia.etherscan.io/tx/0x1d352fbe7c081ce56e9225f778cc61b104af3f0411a983ea9207f6d1b6695d84) | ok | 895430 | 0.000957755 | 12336443 |
| startSolo | [0xb19a0b04…](https://sepolia.etherscan.io/tx/0xb19a0b044a2cf3c4afa9f8102f4e487b22eb62f7fdab08cf2a44e51ccf5281c7) | ok | 1179507 | 0.000960333 | 12336445 |
| moveWardens [9,12,14] | [0x1321f034…](https://sepolia.etherscan.io/tx/0x1321f03448cf48f902aebbd6be275c13a14fd19095cef3902f77c57f9aaf5a3e) | ok | 1463828 | 0.000967582 | 12336446 |
| moveWardens [17,20,22] | [0x85fd7700…](https://sepolia.etherscan.io/tx/0x85fd77000c722d1764d746b97688f044f4bcad0df41ea3c8f14a27f8570e45a1) | ok | 1463832 | 0.000969032 | 12336447 |
| moveWardens [18,28,22] | [0xc4963662…](https://sepolia.etherscan.io/tx/0xc4963662fa4176328effcd6ea1d20bd9de00d9b466a13d1743a1f54edceee728) | ok | 1580972 | 0.000966537 | 12336449 |
| moveWardens [17,28,22] | [0xf617a0b7…](https://sepolia.etherscan.io/tx/0xf617a0b742b1794a276b006350876f9c68786e9c71037bf7767a9ccae0971d0a) | ok | 1463470 | 0.000862175 | 12336451 |
| moveWardens [16,28,22] | [0x8de0f5bb…](https://sepolia.etherscan.io/tx/0x8de0f5bb159334e85783daa764ba0e99375875f113f01df3066a5ff5b8d9f305) | ok | 1463470 | 0.000901083 | 12336452 |
| moveWardens [17,28,22] | [0x3f09e63f…](https://sepolia.etherscan.io/tx/0x3f09e63f1d1e66d9236f34d8de60a8f9450ff87f60b31ad471d6e0656837b7f5) | ok | 1580808 | 0.000927492 | 12336453 |
| moveWardens [16,28,22] | [0x1233926a…](https://sepolia.etherscan.io/tx/0x1233926aa7c1b6e6b27f959211cf44392d53e465c1acfed8ba55c5aa8b179855) | ok | 1463466 | 0.000939161 | 12336455 |
| moveWardens [17,28,22] | [0xc51520cf…](https://sepolia.etherscan.io/tx/0xc51520cf6269be5592892539477e64e2f3e39f2def73fa78f265cfdd5ec98864) | ok | 1463470 | 0.000993759 | 12336457 |
| moveWardens [9,28,22] | [0x21f5c51b…](https://sepolia.etherscan.io/tx/0x21f5c51b0130284481530414c6099c17908e093f72194f6c5d328550e4c0c036) | ok | 1580812 | 0.000972347 | 12336458 |
| moveWardens [8,28,22] | [0x0c61f8f1…](https://sepolia.etherscan.io/tx/0x0c61f8f1c37ece6ef8aa7912167d77eeed93d1f5f70f9bc4ae7ceed5236d1253) | ok | 1463466 | 0.000997944 | 12336460 |
| resolve | [0x70775bf1…](https://sepolia.etherscan.io/tx/0x70775bf15ad98c8c6d67dc0d15448436aef8881f297bd68208c0fc2fc063e361) | ok | 1405789 | 0.001012248 | 12336461 |

total fee: 0.00002479840050637 ETH

### Game 6 (first complete UI game: caught on turn 6, resolve on the first try)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| startSolo | [0x56bcf4de…](https://sepolia.etherscan.io/tx/0x56bcf4de70e3b37d455ecfbc92713d3accb58d37e99bfd45cba6fef67de60e60) | ok | 1179507 | 0.001114951 | 12336267 |
| moveWardens [9,12,14] | [0x49f8cd23…](https://sepolia.etherscan.io/tx/0x49f8cd2393d6a6252907211306bf8506a095f833ece223ecff5ff9ac94d044fe) | ok | 1463832 | 0.001072935 | 12336268 |
| moveWardens [17,20,22] | [0x64b20e6d…](https://sepolia.etherscan.io/tx/0x64b20e6df9f2d3dbd8d17ed720d18ce7694d704c78e0ef331857299458e52bab) | ok | 1463832 | 0.000993344 | 12336270 |
| moveWardens [18,28,22] | [0x98ebfeb0…](https://sepolia.etherscan.io/tx/0x98ebfeb0f828317d8475ab6e3b613714d4ba53811b0d3131fdf4dc3207f6824f) | ok | 1580972 | 0.000987584 | 12336271 |
| moveWardens [17,28,22] | [0x40049bca…](https://sepolia.etherscan.io/tx/0x40049bca6d6be9baf8a0dfe3d03d9ddcfa071b3e0d378b0c51336eec75118222) | ok | 1463470 | 0.000969457 | 12336273 |
| moveWardens [17,27,22] | [0x596de0c1…](https://sepolia.etherscan.io/tx/0x596de0c11248ab61ac334538ca55b7e149b76c98b532e2df83cb6e4a23be6534) | ok | 1463470 | 0.001087824 | 12336274 |
| moveWardens [16,26,22] | [0x29966eb9…](https://sepolia.etherscan.io/tx/0x29966eb99fb52e7b36d6542ea39a6b10cde9367c72fe377e58d2700d748efab1) | ok | 1580989 | 0.001014016 | 12336276 |
| resolve | [0xef3c8f53…](https://sepolia.etherscan.io/tx/0xef3c8f53778ccbc6e0c655d00430dd767550d36fa02bbd66b516626b39863c8b) | ok | 1029540 | 0.000999036 | 12336277 |

total fee: 0.000011543585172267 ETH

### Games 8 and 9 (both caught; resolve on the first try)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| startSolo | [0x7d5ce18a…](https://sepolia.etherscan.io/tx/0x7d5ce18a194057e1ca77332acfffdcf20cf71fb1877c7fc8740aaae2ab201f3f) | ok | 1179511 | 0.000938237 | 12336336 |
| moveWardens [9,12,14] | [0xbd5801eb…](https://sepolia.etherscan.io/tx/0xbd5801eb952743e118037bd8d9c975d30af1e565a2100eea875f86905412cc21) | ok | 1463832 | 0.000967356 | 12336337 |
| moveWardens [17,20,22] | [0xb7af630f…](https://sepolia.etherscan.io/tx/0xb7af630fa28166a99369ea97d12a314f351bbff1d5f87274675b4ce6c8a8ed31) | ok | 1463828 | 0.001003186 | 12336339 |
| moveWardens [18,28,22] | [0xc2b3955e…](https://sepolia.etherscan.io/tx/0xc2b3955eef4b401fde9daa2c6aa0c99ce25877b98cadb5b3b220eea7e6264d34) | ok | 1580972 | 0.001014927 | 12336340 |
| moveWardens [18,27,22] | [0xbe088c1d…](https://sepolia.etherscan.io/tx/0xbe088c1ddb3adbe0da7a56ecf0414efea69bc90537ed49b25bc9a1b79c3c14a5) | ok | 1463470 | 0.001138351 | 12336341 |
| resolve | [0xb6843c41…](https://sepolia.etherscan.io/tx/0xb6843c418cb43d7059ea994d4fd4849ecbef587c795a57ed538f2050c2aac1fe) | ok | 895442 | 0.001406921 | 12336343 |
| startSolo | [0x90b5b55d…](https://sepolia.etherscan.io/tx/0x90b5b55d9a111b1aff5c7bd442fa135b72ba7c1979913b8c08aa595ff346bb82) | ok | 1179511 | 0.001297678 | 12336345 |
| moveWardens [9,12,14] | [0x054114c3…](https://sepolia.etherscan.io/tx/0x054114c3b4f31bfab8fabee0f601ec6bf2a100927fbc7a773a4bcd5aa8864290) | ok | 1463832 | 0.00117619 | 12336347 |
| moveWardens [17,20,22] | [0xe90cc15c…](https://sepolia.etherscan.io/tx/0xe90cc15c19df594c261e95c6660357a29329821719679b67785c7521d0d20ffa) | ok | 1463828 | 0.001104451 | 12336349 |
| moveWardens [18,28,22] | [0x86bce79d…](https://sepolia.etherscan.io/tx/0x86bce79dbec79c4c677637d28f261dab17501e6346788e01cb0ab4d3ccaa677b) | ok | 1580968 | 0.001038767 | 12336353 |
| moveWardens [18,29,23] | [0xc5ab6221…](https://sepolia.etherscan.io/tx/0xc5ab62213eb5d2adefc3cd90332c28d9ddd1011d2b309d856f86a21e5a516c22) | ok | 1463651 | 0.001020875 | 12336355 |
| moveWardens [18,29,31] | [0x0c1d9396…](https://sepolia.etherscan.io/tx/0x0c1d9396f138f8cec7207b6532bc8e21cfa8f8f0a3907690b24890d1cfdd52ba) | ok | 1463466 | 0.001049215 | 12336356 |
| resolve | [0x24bcd33c…](https://sepolia.etherscan.io/tx/0x24bcd33cfe356d60b5951f3965aae08d34881b9cd0858a39fa215280736307ab) | ok | 1016427 | 0.001001006 | 12336357 |

total fee: 0.000019080027587202 ETH

### Games 10 and 11 (10 escaped after 10 turns; 11 stopped on an RPC timeout, see Issues)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| startSolo | [0x5f27f86e…](https://sepolia.etherscan.io/tx/0x5f27f86e073a1db6480deb3a2625c4419cb2eb2c115af2652f06531b23ad3ed8) | ok | 1179507 | 0.00096634 | 12336405 |
| moveWardens [9,12,14] | [0xff0dacd7…](https://sepolia.etherscan.io/tx/0xff0dacd7f266af729548cfaf88dd5619ba777d87ab248b76fb9ab822734e165a) | ok | 1463832 | 0.000950771 | 12336406 |
| moveWardens [17,20,22] | [0xef60f5ee…](https://sepolia.etherscan.io/tx/0xef60f5ee2940214a89abaca785e9d5d67f480763fb38f864504c3a57079404cd) | ok | 1463828 | 0.000947994 | 12336408 |
| moveWardens [18,28,22] | [0x8b04415a…](https://sepolia.etherscan.io/tx/0x8b04415afd522251e4ac56e526cc5093a4024b299673cab82a53916d61ce3d3c) | ok | 1580972 | 0.000855361 | 12336411 |
| moveWardens [17,28,22] | [0x20129058…](https://sepolia.etherscan.io/tx/0x20129058971fee8669c99c10a72da82c60838a03034d043b850a24585da2a9d1) | ok | 1463470 | 0.000930025 | 12336413 |
| moveWardens [16,28,22] | [0x15f885a3…](https://sepolia.etherscan.io/tx/0x15f885a32420b1a9824132d6ec5d179f0d7794838d77b5c05f90574b57d2d821) | ok | 1463466 | 0.000985804 | 12336414 |
| moveWardens [17,28,22] | [0x631c631c…](https://sepolia.etherscan.io/tx/0x631c631cf1e95c7ac5b001ff90ced5edc86ce882fc9c03108baf054062b9ec90) | ok | 1580808 | 0.000901265 | 12336416 |
| moveWardens [16,28,22] | [0x9ccb950a…](https://sepolia.etherscan.io/tx/0x9ccb950a1cfbe70a75cb247f469b0ab1fe1749a25c3747563758f5f646ef25e9) | ok | 1463466 | 0.001010805 | 12336418 |
| moveWardens [17,28,22] | [0x500d3d35…](https://sepolia.etherscan.io/tx/0x500d3d35a6403e3c41cf03df023ef69043732dd1aa7b1a8828497517ff782905) | ok | 1463470 | 0.000981407 | 12336419 |
| moveWardens [9,28,22] | [0x1fc4a0f3…](https://sepolia.etherscan.io/tx/0x1fc4a0f363904ee7f5b38f91cd7d11e32708c72130552c3e4881c4c9e893bf15) | ok | 1580816 | 0.001068086 | 12336421 |
| moveWardens [10,28,22] | [0x529da429…](https://sepolia.etherscan.io/tx/0x529da429cb16808801dfc03c1102b8e7da49aecf0cb579ea85d6e6e7384c90ed) | ok | 1463470 | 0.00089491 | 12336423 |
| resolve | [0x45db5428…](https://sepolia.etherscan.io/tx/0x45db542836a2c6baa40d2a165e1d4e00e38918bd865a2cd78b7d38e73b1831c7) | ok | 1405789 | 0.000933369 | 12336425 |
| startSolo | [0x55e1979f…](https://sepolia.etherscan.io/tx/0x55e1979f5ffca2c72aa6c00518ff698677f5f0138cfaf8ff240dc28ca80a1414) | ok | 1179507 | 0.000979161 | 12336427 |

total fee: 0.000017880763961374 ETH

### Game 7 (stopped at turn 3: the relayer request never answered and the UI had no per-request timeout, see Issues)

| call | tx | status | gas used | gas price (gwei) | block |
|---|---|---|---|---|---|
| startSolo | [0x8be5569e…](https://sepolia.etherscan.io/tx/0x8be5569e10dba39633d5495514c3277e93a250a31a2bb35ff1de93824cd39b6f) | ok | 1179511 | 0.001027004 | 12336283 |
| moveWardens [9,12,14] | [0x5f053ecb…](https://sepolia.etherscan.io/tx/0x5f053ecba52082f4333d810e9b0be03e9c8cf73bd16dde0510479af17b7c132d) | ok | 1463828 | 0.001053124 | 12336285 |
| moveWardens [17,20,22] | [0xf1017695…](https://sepolia.etherscan.io/tx/0xf101769553e933851e734d3ce1b16ed1504c7e8252c72f525e6862f72dd5ce9f) | ok | 1463832 | 0.001050001 | 12336287 |
| moveWardens [18,28,22] | [0xe84800ab…](https://sepolia.etherscan.io/tx/0xe84800abf795996bf450e604b2a73bbd81066d13f9da29e59f73fe9e9e681c25) | ok | 1580972 | 0.001063933 | 12336289 |

total fee: 0.000005972028260424 ETH
## e2e solo round, game 15, S6 (2026-12-14T15:33:29.860Z)

- Contract: [0xE551396c3Af3051bBe59438d408e04E9f8534312](https://sepolia.etherscan.io/address/0xE551396c3Af3051bBe59438d408e04E9f8534312), game 15, outcome **Caught**, played by PLAYER1 (0x00BA2C91B4fe8973C0f884b096ca53Fb2a7937B2)
- Spend: 0.000011044903197777 ETH from PLAYER1 for the whole round
- Relayer: @zama-fhe/relayer-sdk against https://relayer.testnet.zama.org; decrypt latency measured from the tx receipt
- Replay: ✔ spawn in rows 2-3; ✔ every step is a stay or an orthogonal neighbour; ✔ never steps onto a Warden; ✔ frozen after capture; ✔ surfaced cells match the trail; ✔ outcome matches the first Warden landing; ✔ solo flee rule (safe step if one exists, else stay)

| step | tx | gas | gas price (gwei) | wall ms | note |
|---|---|---|---|---|---|
| reuse deployment |  |  |  |  | 0xE551396c3Af3051bBe59438d408e04E9f8534312 |
| startSolo -> game 15 (PLAYER1) | [0x7cbf1f8c…](https://sepolia.etherscan.io/tx/0x7cbf1f8c7191384b01007e5cc3b31255d2c774c8c28388bc908288aaa341b1c1) | 1179511 | 0.001148989 | 11568 |  |
| turn 1: moveWardens [9,12,14] | [0x233d1413…](https://sepolia.etherscan.io/tx/0x233d1413062f12e7d4d33d278ed382a574d2168050437adaae2c4d401963a79e) | 1463832 | 0.001131828 | 23640 |  |
| turn 1: decrypt caught |  |  |  | 3127 | caught=false (1 tries) |
| turn 2: moveWardens [17,20,22] | [0x59f76a3a…](https://sepolia.etherscan.io/tx/0x59f76a3a9431f33b73c0350b7e5d44290c474ddd220f6e7c399eb95d81869007) | 1463832 | 0.001185852 | 9154 |  |
| turn 2: decrypt caught |  |  |  | 6020 | caught=false (1 tries) |
| turn 3: moveWardens [18,28,22] | [0x35a0ffed…](https://sepolia.etherscan.io/tx/0x35a0ffed5cb32ad59dea937a11c51f70e46d5981dfa80a18c6e7b0d110db4acb) | 1580972 | 0.001169033 | 6296 |  |
| turn 3: decrypt caught |  |  |  | 5371 | caught=false (1 tries) |
| turn 3: decrypt surfaced pos |  |  |  | 8007 | Tinsel seen at cell 31 |
| turn 4: moveWardens [18,29,23] | [0x8e47b743…](https://sepolia.etherscan.io/tx/0x8e47b74365deb1c13ddb307c0be6b53beaebad8700637f0ec1466f3744315ec7) | 1463647 | 0.001200964 | 4296 |  |
| turn 4: decrypt caught |  |  |  | 4861 | caught=false (1 tries) |
| turn 5: moveWardens [18,29,31] | [0x8917cc53…](https://sepolia.etherscan.io/tx/0x8917cc534982c8280c08681a6a043d622320170b59273c8441a4aea1748202e7) | 1463466 | 0.001071714 | 18765 |  |
| turn 5: decrypt caught |  |  |  | 5415 | caught=true (1 tries) |
| resolve (checkSignatures) by PLAYER1 | [0xf214425d…](https://sepolia.etherscan.io/tx/0xf214425ded6532f3337ce2950996066fc0b1a5e3873c40093dd345e96c76c771) | 1016415 | 0.001104422 | 6166 | Caught |
| decrypt trail (6 handles, 1 call) |  |  |  | 3675 | [23,31,31,31,31,31] |
| off-chain trail replay |  |  |  |  | all checks pass (7 checks) |

