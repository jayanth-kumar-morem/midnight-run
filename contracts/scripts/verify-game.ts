/**
 * Independently verify a finished Midnight Run game from public data only. Read-only: sends no transaction and
 * needs no key.
 *
 * Usage:  GAME_ID=12 npx hardhat run scripts/verify-game.ts --network sepolia
 *         (MIDNIGHT_RUN_ADDRESS defaults to the S4 Sepolia deployment; VERIFY_LOOKBACK_BLOCKS defaults to 50000)
 *
 * Steps:
 *  1. getGame(id): the game must be Caught or Escaped.
 *  2. Events: GameStarted, WardensMoved (Warden cells per turn), Surfaced, Resolved and TrailRevealed.
 *  3. The TrailRevealed handles must equal the trailHandles(id) view.
 *  4. One relayer public decrypt of the current caught bit, every surfaced position and the whole trail. The relayer
 *     returns the cleartexts and a KMS-signed proof.
 *  5. Onchain proof check: isCaughtProofValid(id, cleartext, proof) runs FHE.isPublicDecryptionResultValid in an
 *     eth_call, and the decrypted bit must match the stored status.
 *  6. The off-chain replay (shared/replay.ts): legal steps, never onto a Warden, frozen after capture, surfacings
 *     match the trail, and the outcome matches the first Warden landing.
 * Exit code 0 only if every check passes.
 */
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { ethers, fhevm, network } from "hardhat";

import { cellFromOneHot } from "../../shared/grid";
import { replayGame } from "../../shared/replay";
import { MidnightRun } from "../types";

const DEFAULT_ADDRESS = "0xE551396c3Af3051bBe59438d408e04E9f8534312";
const STATUS = ["None", "Active", "Caught", "Escaped"];
const CHUNK = 5_000;

type DecryptResult = {
  clearValues: Record<string, bigint | boolean | string>;
  abiEncodedClearValues: `0x${string}`;
  decryptionProof: `0x${string}`;
};

async function main() {
  const id = BigInt(process.env.GAME_ID ?? "0");
  if (id <= 0n) throw new Error("set GAME_ID");
  const local = network.name === "localhost" || network.name === "hardhat";
  if (local) await fhevm.initializeCLIApi();
  const address = process.env.MIDNIGHT_RUN_ADDRESS ?? DEFAULT_ADDRESS;
  const game = (await ethers.getContractAt("MidnightRun", address)) as unknown as MidnightRun;
  let failures = 0;
  const check = (ok: boolean, what: string, detail = "") => {
    if (!ok) failures++;
    console.log(`${ok ? "OK  " : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
  };

  const g = await game.getGame(id);
  const status = STATUS[Number(g.status)];
  const mode = Number(g.mode) === 0 ? "solo" : "pvp";
  console.log(`game ${id} on ${network.name} at ${address}: ${mode}, ${status}, turn ${g.turn}/${g.maxTurns}`);
  if (status !== "Caught" && status !== "Escaped")
    throw new Error(`game is ${status}; only finished games can be verified`);

  // Events, in chunks backwards from the head until GameStarted is found.
  const head = await ethers.provider.getBlockNumber();
  const lookback = Number(process.env.VERIFY_LOOKBACK_BLOCKS ?? 50_000);
  const moved: { turn: number; pawns: number[] }[] = [];
  const surfacedEv: { turn: number; handle: string }[] = [];
  let trailEv: string[] | null = null;
  let resolvedStatus: number | null = null;
  let started = false;
  // The public RPC load-balances across nodes, and one may not have the head block another just reported: retry.
  const logs = async <T>(q: () => Promise<T>): Promise<T> => {
    for (let i = 0; ; i++) {
      try {
        return await q();
      } catch (e) {
        if (i >= 5) throw e;
        await new Promise((r) => setTimeout(r, 2_000));
      }
    }
  };
  for (let to = head; to > head - lookback && !started; to -= CHUNK) {
    const from = Math.max(0, to - CHUNK + 1);
    for (const e of await logs(() => game.queryFilter(game.filters.WardensMoved(id), from, to)))
      moved.push({ turn: Number(e.args.turn), pawns: e.args.pawns.map(Number) });
    for (const e of await logs(() => game.queryFilter(game.filters.Surfaced(id), from, to)))
      surfacedEv.push({ turn: Number(e.args.turn), handle: e.args.posHandle });
    for (const e of await logs(() => game.queryFilter(game.filters.TrailRevealed(id), from, to)))
      trailEv = [...e.args.handles];
    for (const e of await logs(() => game.queryFilter(game.filters.Resolved(id), from, to)))
      resolvedStatus = Number(e.args.status);
    started = (await logs(() => game.queryFilter(game.filters.GameStarted(id), from, to))).length > 0;
  }
  check(
    started,
    "GameStarted event found",
    started ? "" : `not within ${lookback} blocks; raise VERIFY_LOOKBACK_BLOCKS`,
  );
  moved.sort((a, b) => a.turn - b.turn);
  surfacedEv.sort((a, b) => a.turn - b.turn);
  check(
    moved.length === Number(g.turn) && moved.every((m, i) => m.turn === i + 1),
    "one WardensMoved event per turn",
    `${moved.length} events for ${g.turn} turns`,
  );
  check(
    resolvedStatus === Number(g.status),
    "Resolved event matches the stored status",
    String(STATUS[resolvedStatus ?? 0]),
  );

  const trailView = [...(await game.trailHandles(id))];
  check(
    trailEv !== null && trailEv.length === trailView.length && trailEv.every((h, i) => h === trailView[i]),
    "TrailRevealed handles equal trailHandles(id)",
    `${trailView.length} handles`,
  );

  // One relayer call: the current caught bit, every surfaced position and the whole trail.
  const caughtH = await game.caughtHandle(id);
  const handles = [...new Set([caughtH, ...surfacedEv.map((s) => s.handle), ...trailView])];
  let decryptRaw: (h: string[]) => Promise<DecryptResult>;
  if (local) {
    decryptRaw = async (h) => (await fhevm.publicDecrypt(h)) as unknown as DecryptResult;
  } else {
    const instance = await createInstance({ ...SepoliaConfig, network: (network.config as { url: string }).url });
    decryptRaw = async (h) => (await instance.publicDecrypt(h)) as unknown as DecryptResult;
  }
  const t = Date.now();
  const all = await decryptRaw(handles);
  console.log(`public decrypt of ${handles.length} handles: ${Date.now() - t} ms`);

  // Onchain proof check for the caught bit alone (the contract checks exactly [caughtHandle]).
  const single = await decryptRaw([caughtH]);
  const [valid, caught] = await game.isCaughtProofValid(id, single.abiEncodedClearValues, single.decryptionProof);
  check(valid, "KMS proof of the caught bit is valid onchain (isCaughtProofValid)");
  check(caught === (status === "Caught"), "decrypted caught bit matches the status", `caught=${caught}`);

  // Tamper test: the same proof with the opposite cleartext must be rejected.
  const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [!caught]) as `0x${string}`;
  // The KMS verifier may answer false or revert (it reverted on Sepolia); both count as rejected.
  const forgedValid = await game
    .isCaughtProofValid(id, forged, single.decryptionProof)
    .then(([v]) => v)
    .catch(() => false);
  check(!forgedValid, "a forged cleartext with the same proof is rejected");

  const trail = trailView.map((h) => cellFromOneHot(BigInt(all.clearValues[h] as bigint)));
  const surfaced = surfacedEv.map((s) => ({
    turn: s.turn,
    cell: cellFromOneHot(BigInt(all.clearValues[s.handle] as bigint)),
  }));
  console.log(`trail: [${trail.join(", ")}]`);
  console.log(`wardens by turn: ${moved.map((m) => `[${m.pawns.join(",")}]`).join(" ")}`);
  const replay = replayGame({
    mode,
    trail,
    pawnsByTurn: moved.map((m) => m.pawns),
    surfaced,
    outcome: status === "Caught" ? "caught" : "escaped",
    maxTurns: Number(g.maxTurns),
  });
  for (const c of replay.checks) check(c.ok, `replay: ${c.name}`, c.detail);

  console.log(failures === 0 ? "VERIFIED: every check passed" : `NOT VERIFIED: ${failures} check(s) failed`);
  if (failures) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
