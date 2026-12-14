# S1 report: spike (council M1), Mon 14 Dec 2026

**Status: S1_DONE NEEDS_FUNDING.**
- The game core and mock tests are done: **15/15 passing**. HCU is far below the limits, so no mitigation tier was needed.
- The Sepolia spike script is written and dry-run on a local node, but it was **not run on Sepolia**: the DEPLOYER, PLAYER1 and PLAYER2 wallets each hold 0.0 Sepolia ETH. No faucet was tried.
- Separately, a read-only check confirmed that public decrypt through the deprecated `@zama-fhe/relayer-sdk` still works against the Sepolia testnet relayer, and that the returned KMS proof verifies on Sepolia.

## What was built

- `contracts/contracts/GridMasks.sol`: a plaintext library for the 8x4 grid, with `cell = row*8 + col` and a one-hot `uint32`.
  - Edge masks: `NOT_COL0 0xFEFEFEFE`, `NOT_COL7 0x7F7F7F7F`, `NOT_ROW0 0xFFFFFF00`, `NOT_ROW3 0x00FFFFFF`.
  - `neighbours(cell)` (no wrap-around), `isStepOrStay`, `pawnMask`, and `dangerMask` (the pawn cells plus their neighbours).
- `contracts/contracts/MidnightRun.sol`, which inherits `ZamaEthereumConfig`:
  - `startSolo()`: `pos = FHE.shl(FHE.asEuint32(1), FHE.add(FHE.randEuint8(16), 16))`. That is uniform over rows 2-3 (cells 16-31). `caught` starts as `FHE.asEbool(false)`. Wardens start on cells `[1, 4, 6]` (row 0).
  - `moveWardens(id, uint8[3] to)`:
    1. Plaintext checks: only the game's `wardens` address may move; each pawn stays or takes one orthogonal step inside the grid; pawns must not overlap; turns are capped at `MAX_TURNS = 10`. Errors are custom and depend only on plaintext.
    2. Capture: `caught |= ne(and(pos, pawnMask), 0)`.
    3. Flee-biased bot step, as specified in council §5:
       - Four masked scalar-shift candidates (E/W/S/N).
       - `safe_k = ne(and(cand_k, ~danger), 0)`.
       - One `randEuint8`, split into 4 bits.
       - Pass 1 selects any safe candidate, so Tinsel always moves when a safe cell exists. Pass 2 overrides with each safe candidate whose random bit is set.
    4. Freeze: `pos = select(caught, pos, next)`.
    5. Then `allowThis(pos)`, `allowThis(caught)` and `makePubliclyDecryptable(caught)`.
  - ACL: `FHE.allowThis` only. **There is no `FHE.allow` anywhere.**
  - Events:
    - `GameStarted(id, mode, wardens, fugitive, pawns)`
    - `WardensMoved(id, turn, pawns)`
    - `FugitiveMoved(id, turn)`, emitted every turn so it says nothing about whether Tinsel moved
    - `CatchCheck(id, turn, caughtHandle)`
  - Views: `getGame` (plaintext), `posHandle`, `caughtHandle` (handles only), and `isCaughtProofValid(id, cleartexts, proof)`. The last one is a view that reads the handle from storage and calls `FHE.isPublicDecryptionResultValid`. It is the S1 stand-in for S2's state-changing `resolve` with `FHE.checkSignatures`.
  - Mode, Status, `fugitive` and `lastActionAt` are already in the struct for PvP and resolve in S2.
- `contracts/contracts/test/MidnightRunHarness.sol`: **test only**. `startSoloAt(cell, pawns)` places Tinsel and the pawns on chosen cells for deterministic capture and cornering tests. It is never deployed outside the mock.
- `shared/grid.ts`: the TypeScript mirror of GridMasks, used by the tests and later by the frontend trail replay.
- `contracts/test/MidnightRun.ts`: 15 mock tests (below).
- `contracts/scripts/spike-sepolia.ts`, which runs in this order:
  1. Balance check: prints `NEEDS_FUNDING` and exits 2 below 0.01 ETH.
  2. Deploy, or reuse via `MIDNIGHT_RUN_ADDRESS`.
  3. `startSolo`, then 2 turns.
  4. Relayer `publicDecrypt(caught)`, retried until ready, timing latency from the turn-2 receipt.
  5. Onchain proof check: real proof, then a forged cleartext.
  6. Append the results to `docs/sepolia-run.md`.

  `--network localhost` runs it as a dry run against a local `npx hardhat node`.
- `contracts/scripts/relayer-check.ts`: a read-only Sepolia check of the relayer-sdk public-decrypt path. It needs no funds or keys.
- The template's `FHECounter` contract, tests and task were removed. `deploy/deploy.ts` now deploys `MidnightRun`, and `tsconfig.json` includes `scripts/`.
- Docs: `docs/sepolia-run.md` is new, and `docs/API-NOTES.md` gained §12 (S1 findings).

## Test results: `npx hardhat test`, 15 passing, 0 failing

| Area | Test |
|---|---|
| spawn | 24 random spawns: all one-hot, all in rows 2-3, none in the Wardens' danger area, ≥6 distinct cells |
| spawn | initial public game state |
| pawns | stays and orthogonal steps are accepted; turn counter and pawns update |
| pawns | rejected with custom errors: diagonal, 2-step, off-grid (32, 255), overlap, row wrap-around (7→8) |
| pawns | rejected: a non-wardens caller, an unknown game, a move after turn 10 |
| capture | a Warden landing on Tinsel sets `caught` = true (mock decrypt); Tinsel stays frozen afterwards even when the Warden leaves |
| capture | a miss leaves `caught` = false |
| capture | `caught` is publicly decryptable (`fhevm.publicDecrypt`); `isCaughtProofValid` returns true with the real proof and rejects a tampered cleartext and a stale proof from an earlier turn |
| bot step | cornered at cell 31 with both neighbours in danger: Tinsel stays |
| bot step | only one safe neighbour: Tinsel takes it |
| bot step | randomized, 6 games × 10 turns with greedy and random Wardens. Each step is a stay or an orthogonal step, never onto a Warden, and never into danger. It always moves when a safe neighbour exists and stays only when none does. `caught` matches a plaintext model, and Tinsel is frozen once caught. Last run: 49 flee moves, 4 cornered stays, 3 captures |
| confidentiality | ACL `isAllowed(pos/caught, deployer/wardens/other)` is false and `isAllowed(…, contract)` is true; `isAllowedForDecryption(caught)` is true and `(pos)` is false; `userDecrypt(pos)` by the deployer fails; `publicDecrypt(pos)` fails |
| confidentiality | events are exactly the four listed with exactly the expected fields; no event argument contains a position handle or a one-hot position value (>31) |
| confidentiality | gas per `moveWardens` turn is identical across 9 games with different hidden positions, including captured ones: 612,761 per turn (mock) |
| HCU | `startSolo` and `moveWardens` are under 20M global and 5M depth |

## HCU and gas (measured on the Hardhat FHEVM mock only, not on Sepolia)

| tx | global HCU | HCU depth | gas (mock) |
|---|---|---|---|
| `startSolo` | 269,096 (1.3% of 20,000,000) | 269,032 (5.4% of 5,000,000) | 279,517 (first game in a fresh contract: 296,617) |
| solo `moveWardens` (41 FHE ops) | **1,817,000 (9.1%)** | **674,000 (13.5%)** | 612,404 (non-harness contract); 612,761 (harness) |
| deploy `MidnightRun` | – | – | 2,329,972 (local node dry run) |

**Mitigation tiers: none applied.** The heaviest transaction uses under 14% of either limit. Gas on Sepolia may differ from the mock, because the real host contracts are not the mock's. HCU follows the documented per-op cost table, which the plugin uses for its accounting.

## Sepolia status

- **NEEDS_FUNDING.** On block 12335626, DEPLOYER, PLAYER1 and PLAYER2 each held 0.0 ETH. `spike-sepolia.ts` printed `NEEDS_FUNDING` and sent nothing.
  - To run it once funded (≥0.01 ETH on DEPLOYER): `cd contracts && npx hardhat run scripts/spike-sepolia.ts --network sepolia`.
- The script's full flow (deploy → start → 2 turns → public decrypt → onchain proof check, plus the forged-cleartext revert) passed as a dry run against a temporary local `npx hardhat node`. That node was killed afterwards.
- **The relayer SDK still works on Sepolia**, checked with `scripts/relayer-check.ts` and recorded in `docs/sepolia-run.md`:
  - The check found a real publicly decryptable handle from another contract via ACL `AllowedForDecryption` logs.
  - With 0.4.1, `createInstance` took 6.6 s and `publicDecrypt` 3.8 s. With 0.4.5, they took 7.8 s and 2.9 s, plus a "deprecated" warning.
  - `KMSVerifier.verifyDecryptionEIP712KMSSignatures` returned `true` for the real result and reverted for a tampered one.
  - **No switch to `@zama-fhe/sdk` was needed.**

## Deviations and notes

1. **`isCaughtProofValid` is a view** using `FHE.isPublicDecryptionResultValid`, not a state-changing `resolve` with `FHE.checkSignatures`. That is enough for the spike's "verify onchain" check. S2 adds `resolve` with `checkSignatures` plus replay protection, as the council plan specifies.
2. **A test-only harness contract** (`MidnightRunHarness`) builds positions with a trivial encryption, so capture and cornering are deterministic. It lives in `contracts/contracts/test/` and is not deployed.
3. **The start pawns `[1, 4, 6]` and the E, W, S, N candidate order are provisional.** The council's 19:00-19:20 simulator step may retune them. Because pass 2 lets later candidates override earlier ones, N is favoured over S, W and E; the bias is documented in NatSpec.
4. **Starting a solo game takes no payment or cooldown**, and anyone can start games. Fine for a testnet game.
5. **Lint**: solhint reports 0 errors and 67 warnings (mostly missing NatSpec, plus gas-style hints). `eslint`, `prettier` and `tsc` are clean for the test and script code. NatSpec is planned for S5.
6. **Housekeeping**:
   - The temporary local `hardhat node` (port 8545) was started for the dry run and killed; the port is free.
   - Nothing was deployed to Sepolia. There is no GitHub repo and no push.
   - No keys were printed; balances and booleans only.
