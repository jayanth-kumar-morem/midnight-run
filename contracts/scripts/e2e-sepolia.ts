/**
 * Full solo round end to end:
 *   deploy (or reuse) -> startSolo -> Wardens' turns until caught or turn 10, each followed by a relayer public
 *   decrypt of the caught bit (and of the surfaced position on turns 3/6/9) -> resolve(id, cleartexts, proof)
 *   (FHE.checkSignatures onchain) -> public decrypt of the whole trail -> off-chain replay check.
 *
 * The Wardens play the belief-greedy strategy from shared/sim.ts using ONLY public information (caught bits,
 * surfacings, their own pawns). It never reads the hidden position.
 *
 * Usage:  npx hardhat run scripts/e2e-sepolia.ts --network sepolia
 *         MIDNIGHT_RUN_ADDRESS=0x... npx hardhat run scripts/e2e-sepolia.ts --network sepolia   (reuse deployment)
 *         npx hardhat run scripts/e2e-sepolia.ts --network localhost   (dry run on a local `npx hardhat node`)
 *         E2E_GAME_ID=3 MIDNIGHT_RUN_ADDRESS=0x... npx hardhat run ...   (resume a finished-but-unresolved game: the
 *           Wardens' moves and surfacings are rebuilt from WardensMoved / Surfaced events, then resolve + replay)
 *         E2E_PLAYER=0|1|2 picks the signer that plays (default 1 = PLAYER1).
 *
 * Keys come only from ../private/.env via hardhat.config.ts; nothing secret is printed.
 * On Sepolia, exits with code 2 and prints NEEDS_FUNDING if the deployer cannot pay for the run.
 */
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import type { ContractTransactionReceipt } from "ethers";
import * as fs from "fs";
import { ethers, fhevm, network } from "hardhat";
import * as path from "path";

import { cellFromOneHot } from "../../shared/grid";
import { replayGame } from "../../shared/replay";
import { Belief, beliefAfterTurn, beliefGreedyStrategy, mulberry32, spawnBelief } from "../../shared/sim";
import { MidnightRun } from "../types";

const MIN_BALANCE = ethers.parseEther("0.005");
const DECRYPT_TIMEOUT_MS = 600_000;
const OUT_MD = path.join(__dirname, "..", "..", "docs", "sepolia-run.md");
const ETHERSCAN = "https://sepolia.etherscan.io";
const STATUS = ["None", "Active", "Caught", "Escaped"];

type Row = { step: string; tx?: string; gas?: bigint; gwei?: string; ms?: number; note?: string };
const gwei = (rc: { gasPrice: bigint }) => ethers.formatUnits(rc.gasPrice, "gwei");
type DecryptResult = {
  clearValues: Record<string, bigint | boolean | string>;
  abiEncodedClearValues: `0x${string}`;
  decryptionProof: `0x${string}`;
};

async function main() {
  const dryRun = network.name === "localhost";
  if (!dryRun && network.name !== "sepolia") throw new Error("run with --network sepolia (or localhost for a dry run)");
  // The plugin must be initialised on every network (not only localhost): its hooks run on contract calls.
  await fhevm.initializeCLIApi();
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) throw new Error("no DEPLOYER_PRIVATE_KEY loaded from ../private/.env");
  // The Wardens player: PLAYER1 by default (signer 1); E2E_PLAYER=0 plays from the deployer.
  const playerIdx = Number(process.env.E2E_PLAYER ?? 1);
  const player = signers[playerIdx] ?? deployer;
  const playerRole = player === deployer ? "DEPLOYER" : `PLAYER${playerIdx}`;

  const bal = await ethers.provider.getBalance(player.address);
  console.log(`${playerRole} (${player.address}) balance: ${ethers.formatEther(bal)} ETH`);
  if (!dryRun && bal < MIN_BALANCE) {
    console.log(
      `NEEDS_FUNDING: ${playerRole} has ${ethers.formatEther(bal)} ETH, need >= ${ethers.formatEther(MIN_BALANCE)}`,
    );
    process.exitCode = 2;
    return;
  }

  // Public decryption: the mock on localhost, the Zama testnet relayer on Sepolia. Retries until ready.
  let decryptRaw: (handles: string[]) => Promise<DecryptResult>;
  if (dryRun) {
    decryptRaw = async (h) => (await fhevm.publicDecrypt(h)) as unknown as DecryptResult;
  } else {
    const instance = await createInstance({ ...SepoliaConfig, network: (network.config as { url: string }).url });
    decryptRaw = async (h) => (await instance.publicDecrypt(h)) as unknown as DecryptResult;
  }
  async function decrypt(handles: string[], since: number): Promise<{ res: DecryptResult; ms: number; tries: number }> {
    let tries = 0;
    let last = "";
    while (Date.now() - since < DECRYPT_TIMEOUT_MS) {
      tries++;
      try {
        const res = await decryptRaw(handles);
        return { res, ms: Date.now() - since, tries };
      } catch (e) {
        last = e instanceof Error ? e.message : String(e);
        await new Promise((r) => setTimeout(r, 3_000));
      }
    }
    throw new Error(`publicDecrypt failed after ${tries} tries: ${last.slice(0, 200)}`);
  }

  const rows: Row[] = [];
  const t0 = () => Date.now();

  // Deploy or reuse
  let game: MidnightRun;
  if (process.env.MIDNIGHT_RUN_ADDRESS) {
    game = (await ethers.getContractAt("MidnightRun", process.env.MIDNIGHT_RUN_ADDRESS)) as unknown as MidnightRun;
    rows.push({ step: "reuse deployment", note: process.env.MIDNIGHT_RUN_ADDRESS });
  } else {
    const s = t0();
    const c = await (await ethers.getContractFactory("MidnightRun")).connect(deployer).deploy();
    await c.waitForDeployment();
    const rc = await c.deploymentTransaction()!.wait();
    game = c as unknown as MidnightRun;
    rows.push({
      step: "deploy MidnightRun (DEPLOYER)",
      tx: rc!.hash,
      gas: rc!.gasUsed,
      gwei: gwei(rc!),
      ms: Date.now() - s,
    });
  }
  const addr = await game.getAddress();
  console.log(`MidnightRun at ${addr}`);
  const events = (rc: ContractTransactionReceipt) =>
    rc.logs.filter((l) => l.address.toLowerCase() === addr.toLowerCase()).map((l) => game.interface.parseLog(l)!);

  let s = t0();
  const resumeId = process.env.E2E_GAME_ID ? BigInt(process.env.E2E_GAME_ID) : undefined;
  let id: bigint;
  const pawnsByTurn: number[][] = [];
  const surfaced: { turn: number; cell: number }[] = [];
  let caught = false;
  let caughtProof: DecryptResult | undefined;
  let firstTurn = 1;
  let caughtH = "";
  if (resumeId === undefined) {
    // Start
    const rcStart = (await (await game.connect(player).startSolo()).wait())!;
    id = events(rcStart).find((e) => e.name === "GameStarted")!.args.id as bigint;
    rows.push({
      step: `startSolo -> game ${id} (${playerRole})`,
      tx: rcStart.hash,
      gas: rcStart.gasUsed,
      gwei: gwei(rcStart),
      ms: Date.now() - s,
    });
    console.log(`game ${id} started (tx ${rcStart.hash})`);
  } else {
    // Resume: rebuild the public history from events (recent blocks only; public RPCs cap getLogs ranges).
    id = resumeId;
    const head = await ethers.provider.getBlockNumber();
    const from = Math.max(0, head - Number(process.env.E2E_LOOKBACK_BLOCKS ?? 5000));
    const moved = await game.queryFilter(game.filters.WardensMoved(id), from, head);
    for (const ev of moved) pawnsByTurn[Number(ev.args.turn) - 1] = ev.args.pawns.map(Number);
    for (const ev of await game.queryFilter(game.filters.Surfaced(id), from, head)) {
      const h = ev.args.posHandle as string;
      const ds = await decrypt([h], Date.now());
      surfaced.push({ turn: Number(ev.args.turn), cell: cellFromOneHot(BigInt(ds.res.clearValues[h] as bigint)) });
    }
    const g = await game.getGame(id);
    if (pawnsByTurn.length !== Number(g.turn) || pawnsByTurn.some((p) => !p))
      throw new Error(
        `resume: found ${pawnsByTurn.length} WardensMoved events for ${g.turn} turns; raise E2E_LOOKBACK_BLOCKS`,
      );
    const ch = await game.caughtHandle(id); // resume: no tx in flight, the view is settled
    caughtH = ch;
    const d = await decrypt([ch], Date.now());
    caught = d.res.clearValues[ch] === true;
    caughtProof = d.res;
    firstTurn = Number(g.turn) + 1;
    rows.push({
      step: `resume game ${id} at turn ${g.turn}`,
      ms: d.ms,
      note: `rebuilt ${pawnsByTurn.length} moves, ${surfaced.length} surfacing(s) from events; caught=${caught}`,
    });
    console.log(`resumed game ${id} at turn ${g.turn}, caught=${caught}`);
  }

  // Turns
  const rng = mulberry32(Number(id) * 7919 + 1);
  let belief: Belief = spawnBelief();
  let pawns = (await game.getGame(id)).pawns.map(Number);
  for (let turn = firstTurn; turn <= 10 && !caught; turn++) {
    pawns = beliefGreedyStrategy(pawns, belief, rng);
    s = t0();
    const rc = (await (await game.connect(player).moveWardens(id, pawns as [number, number, number])).wait())!;
    const confirmed = Date.now();
    pawnsByTurn.push([...pawns]);
    rows.push({
      step: `turn ${turn}: moveWardens [${pawns.join(",")}]`,
      tx: rc.hash,
      gas: rc.gasUsed,
      gwei: gwei(rc),
      ms: confirmed - s,
    });

    // Take the handle from this tx's CatchCheck event, not from a caughtHandle() view call: on Sepolia a view
    // read right after the receipt was once served by a lagging RPC backend and returned the previous turn's
    // handle (game 3: the turn-4 catch was only seen on turn 5).
    const ch = events(rc).find((e) => e.name === "CatchCheck")!.args.caughtHandle as string;
    caughtH = ch;
    const d = await decrypt([ch], confirmed);
    caught = d.res.clearValues[ch] === true;
    caughtProof = d.res;
    rows.push({ step: `turn ${turn}: decrypt caught`, ms: d.ms, note: `caught=${caught} (${d.tries} tries)` });

    belief = beliefAfterTurn(belief, pawns);
    const surf = events(rc).find((e) => e.name === "Surfaced");
    if (surf && !caught) {
      const h = surf.args.posHandle as string;
      const ds = await decrypt([h], confirmed);
      const cell = cellFromOneHot(BigInt(ds.res.clearValues[h] as bigint));
      surfaced.push({ turn, cell });
      belief = new Map([[cell, 1]]);
      rows.push({ step: `turn ${turn}: decrypt surfaced pos`, ms: ds.ms, note: `Tinsel seen at cell ${cell}` });
    } else if (surf) {
      surfaced.push({ turn, cell: -1 }); // filled from the trail below; caught turns need no hunt
    }
    console.log(
      `turn ${turn}: pawns [${pawns.join(",")}] caught=${caught}${surf ? " (surfaced)" : ""} tx ${rc.hash} gas ${rc.gasUsed} decrypt ${d.ms} ms`,
    );
  }

  // Resolve with the KMS proof of the final caught handle (FHE.checkSignatures onchain)
  // Check the proof with the view first, then send. On a revert (seen once on Sepolia: KMSInvalidSigner from
  // FHE.checkSignatures, while the same check passed moments later), decrypt again and retry.
  s = t0();
  let rcRes: ContractTransactionReceipt | undefined;
  for (let attempt = 1; attempt <= 4 && !rcRes; attempt++) {
    if (attempt > 1) {
      await new Promise((r) => setTimeout(r, 15_000));
      caughtProof = (await decrypt([caughtH], Date.now())).res;
    }
    const [valid] = await game.isCaughtProofValid(id, caughtProof!.abiEncodedClearValues, caughtProof!.decryptionProof);
    try {
      rcRes = (await (
        await game.connect(player).resolve(id, caughtProof!.abiEncodedClearValues, caughtProof!.decryptionProof)
      ).wait())!;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 160);
      rows.push({ step: `resolve attempt ${attempt} reverted`, note: `isCaughtProofValid=${valid}; ${msg}` });
      console.log(`resolve attempt ${attempt} failed (proof view valid=${valid}): ${msg}`);
    }
  }
  if (!rcRes) throw new Error("resolve failed after 4 attempts");
  const ev = events(rcRes);
  const status = Number(ev.find((e) => e.name === "Resolved")!.args.status);
  const trailHandles = ev.find((e) => e.name === "TrailRevealed")!.args.handles as string[];
  rows.push({
    step: `resolve (checkSignatures) by ${playerRole}`,
    tx: rcRes.hash,
    gas: rcRes.gasUsed,
    gwei: gwei(rcRes),
    ms: Date.now() - s,
    note: STATUS[status],
  });
  console.log(`resolved: ${STATUS[status]} (tx ${rcRes.hash})`);

  // Decrypt the trail in one relayer call and replay it
  const dt = await decrypt([...trailHandles], Date.now());
  const trail = trailHandles.map((h) => cellFromOneHot(BigInt(dt.res.clearValues[h] as bigint)));
  rows.push({ step: `decrypt trail (${trail.length} handles, 1 call)`, ms: dt.ms, note: `[${trail.join(",")}]` });
  for (const sf of surfaced) if (sf.cell === -1) sf.cell = trail[sf.turn];
  const replay = replayGame({
    mode: "solo",
    trail,
    pawnsByTurn,
    surfaced,
    outcome: status === 2 ? "caught" : "escaped",
    maxTurns: 10,
  });
  for (const c of replay.checks) console.log(`  replay ${c.ok ? "OK  " : "FAIL"} ${c.name}: ${c.detail}`);
  rows.push({
    step: "off-chain trail replay",
    note: `${replay.ok ? "all checks pass" : "FAILED"} (${replay.checks.length} checks)`,
  });
  if (!replay.ok) process.exitCode = 1;

  if (dryRun) {
    console.log("dry run OK (mock); nothing written");
    console.table(rows.map((r) => ({ ...r, gas: r.gas?.toString() })));
    return;
  }

  const md = [
    `## e2e solo round (${new Date().toISOString()})`,
    "",
    `- Contract: [${addr}](${ETHERSCAN}/address/${addr}), game ${id}, outcome **${STATUS[status]}**, played by ${playerRole} (${player.address})`,
    `- Spend: ${ethers.formatEther(bal - (await ethers.provider.getBalance(player.address)))} ETH from ${playerRole} for the whole round`,
    `- Relayer: @zama-fhe/relayer-sdk against ${SepoliaConfig.relayerUrl}; decrypt latency measured from the tx receipt`,
    `- Replay: ${replay.checks.map((c) => `${c.ok ? "✔" : "✘"} ${c.name}`).join("; ")}`,
    "",
    "| step | tx | gas | gas price (gwei) | wall ms | note |",
    "|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.step} | ${r.tx ? `[${r.tx.slice(0, 10)}…](${ETHERSCAN}/tx/${r.tx})` : ""} | ${r.gas ?? ""} | ${r.gwei ?? ""} | ${r.ms ?? ""} | ${r.note ?? ""} |`,
    ),
    "",
  ].join("\n");
  fs.appendFileSync(OUT_MD, md + "\n");
  console.log(`wrote ${OUT_MD}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
