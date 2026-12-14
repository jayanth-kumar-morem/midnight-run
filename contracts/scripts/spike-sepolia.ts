/**
 * S1 spike on Sepolia: deploy MidnightRun, startSolo, 2 Wardens' turns, public-decrypt the caught bit through the
 * relayer (@zama-fhe/relayer-sdk) and verify the KMS proof against the stored handle onchain
 * (MidnightRun.isCaughtProofValid -> FHE.isPublicDecryptionResultValid).
 *
 * Usage:  npx hardhat run scripts/spike-sepolia.ts --network sepolia
 *         MIDNIGHT_RUN_ADDRESS=0x... npx hardhat run scripts/spike-sepolia.ts --network sepolia   (reuse a deployment)
 *
 *         npx hardhat run scripts/spike-sepolia.ts --network localhost (dry run on a local `npx hardhat node`; writes nothing)
 *
 * Keys come only from ../private/.env via hardhat.config.ts. Nothing secret is printed.
 * Exits with code 2 and prints NEEDS_FUNDING if the deployer cannot pay for the run.
 */
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import * as fs from "fs";
import { ethers, fhevm, network } from "hardhat";
import * as path from "path";

import { MidnightRun } from "../types";

const MIN_BALANCE = ethers.parseEther("0.005");
const OUT_MD = path.join(__dirname, "..", "..", "docs", "sepolia-run.md");
const ETHERSCAN = "https://sepolia.etherscan.io";

type Row = { step: string; tx?: string; gas?: bigint; ms?: number; note?: string };

async function main() {
  const dryRun = network.name === "localhost";
  if (!dryRun && network.name !== "sepolia") throw new Error("run with --network sepolia (or localhost for a dry run)");
  // The plugin must be initialised on every network (not only localhost): its hooks run on contract calls.
  await fhevm.initializeCLIApi();
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("no DEPLOYER_PRIVATE_KEY loaded from ../private/.env");

  const bal = await ethers.provider.getBalance(deployer.address);
  console.log(`deployer balance: ${ethers.formatEther(bal)} ETH`);
  if (bal < MIN_BALANCE) {
    console.log(
      `NEEDS_FUNDING: deployer has ${ethers.formatEther(bal)} ETH, need >= ${ethers.formatEther(MIN_BALANCE)}`,
    );
    process.exitCode = 2;
    return;
  }

  const rows: Row[] = [];
  const timed = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
    const t = Date.now();
    const v = await fn();
    return [v, Date.now() - t];
  };

  // Deploy (or reuse)
  let game: MidnightRun;
  if (process.env.MIDNIGHT_RUN_ADDRESS) {
    game = (await ethers.getContractAt("MidnightRun", process.env.MIDNIGHT_RUN_ADDRESS)) as unknown as MidnightRun;
    rows.push({ step: "reuse deployment", note: process.env.MIDNIGHT_RUN_ADDRESS });
  } else {
    const [deployed, ms] = await timed(async () => {
      const c = await (await ethers.getContractFactory("MidnightRun")).connect(deployer).deploy();
      await c.waitForDeployment();
      return c;
    });
    game = deployed as unknown as MidnightRun;
    const rc = await deployed.deploymentTransaction()!.wait();
    rows.push({ step: "deploy MidnightRun", tx: rc!.hash, gas: rc!.gasUsed, ms });
  }
  const addr = await game.getAddress();
  console.log(`MidnightRun at ${addr}`);

  // startSolo
  const [rcStart, msStart] = await timed(async () => (await game.connect(deployer).startSolo()).wait());
  let id = 0n;
  for (const l of rcStart!.logs) {
    const p = game.interface.parseLog(l);
    if (p?.name === "GameStarted") id = p.args.id as bigint;
  }
  rows.push({ step: `startSolo (game ${id})`, tx: rcStart!.hash, gas: rcStart!.gasUsed, ms: msStart });
  console.log(`startSolo game ${id} tx ${rcStart!.hash} gas ${rcStart!.gasUsed}`);

  // Two Wardens' turns
  const turns: [number, number, number][] = [
    [9, 12, 14],
    [17, 20, 22],
  ];
  let lastConfirmedAt = 0;
  let handle = "";
  for (const [i, to] of turns.entries()) {
    const [rc, ms] = await timed(async () => (await game.connect(deployer).moveWardens(id, to)).wait());
    lastConfirmedAt = Date.now();
    // The handle comes from this tx's CatchCheck event (a view read right after the receipt can be stale on Sepolia).
    for (const l of rc!.logs) {
      const p = game.interface.parseLog(l);
      if (p?.name === "CatchCheck") handle = p.args.caughtHandle as string;
    }
    rows.push({ step: `moveWardens turn ${i + 1} -> [${to.join(",")}]`, tx: rc!.hash, gas: rc!.gasUsed, ms });
    console.log(`turn ${i + 1} tx ${rc!.hash} gas ${rc!.gasUsed} (${ms} ms)`);
  }

  // Public decrypt of the caught bit via the relayer, retrying until the coprocessor has computed it.
  const publicDecrypt = dryRun
    ? (h: string[]) => fhevm.publicDecrypt(h)
    : await createInstance({ ...SepoliaConfig, network: (network.config as { url: string }).url }).then(
        (inst) => (h: string[]) => inst.publicDecrypt(h),
      );
  let res: Awaited<ReturnType<typeof publicDecrypt>> | undefined;
  let attempts = 0;
  let lastErr = "";
  while (!res && Date.now() - lastConfirmedAt < 600_000) {
    attempts++;
    try {
      res = await publicDecrypt([handle]);
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      await new Promise((r) => setTimeout(r, 4_000));
    }
  }
  if (!res) throw new Error(`publicDecrypt failed after ${attempts} attempts: ${lastErr.slice(0, 200)}`);
  const decryptMs = Date.now() - lastConfirmedAt;
  const caught = res.clearValues[handle as `0x${string}`];
  rows.push({
    step: "relayer publicDecrypt(caught)",
    ms: decryptMs,
    note: `caught=${String(caught)}; ${attempts} attempt(s); latency measured from turn-2 receipt`,
  });
  console.log(`caught = ${String(caught)} (decrypt ${decryptMs} ms after receipt, ${attempts} attempts)`);

  // Onchain verification against the stored handle (eth_call of a view).
  const [valid, onchainCaught] = await game.isCaughtProofValid(id, res.abiEncodedClearValues, res.decryptionProof);
  const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [!caught]);
  const forgedValid = await game.isCaughtProofValid(id, forged, res.decryptionProof).then(
    (r) => String(r[0]),
    () => "reverted",
  );
  rows.push({ step: "isCaughtProofValid(real proof)", note: `valid=${valid} caught=${onchainCaught}` });
  rows.push({ step: "isCaughtProofValid(forged cleartext)", note: `valid=${forgedValid}` });
  console.log(`onchain proof check: valid=${valid} caught=${onchainCaught}; forged=${forgedValid}`);

  if (dryRun) {
    console.log("dry run OK (mock); nothing written");
    console.table(rows.map((r) => ({ ...r, gas: r.gas?.toString() })));
    return;
  }

  // Report
  const when = new Date().toISOString();
  const md = [
    `## S1 spike run (${when})`,
    "",
    `- Network: Sepolia (chainId 11155111)`,
    `- Contract: [${addr}](${ETHERSCAN}/address/${addr})`,
    `- relayer SDK: @zama-fhe/relayer-sdk (legacy) against ${SepoliaConfig.relayerUrl}`,
    "",
    "| step | tx | gas | wall ms | note |",
    "|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.step} | ${r.tx ? `[${r.tx.slice(0, 10)}…](${ETHERSCAN}/tx/${r.tx})` : ""} | ${r.gas ?? ""} | ${
          r.ms ?? ""
        } | ${r.note ?? ""} |`,
    ),
    "",
  ].join("\n");
  const header = fs.existsSync(OUT_MD)
    ? ""
    : "# Sepolia runs\n\nMeasured on Sepolia; wall-clock times include RPC polling.\n\n";
  fs.appendFileSync(OUT_MD, header + md + "\n");
  console.log(`wrote ${OUT_MD}`);
  if (!valid) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
