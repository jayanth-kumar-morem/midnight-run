/**
 * Read-only Sepolia status: balances of the three configured wallets and whether a deployed MidnightRun matches the
 * current build (runtime bytecode compared with the artifact, ignoring the trailing CBOR metadata).
 *
 * Usage:  MIDNIGHT_RUN_ADDRESS=0x... npx hardhat run scripts/sepolia-status.ts --network sepolia
 *
 * Prints addresses and balances only. Keys come from ../private/.env via hardhat.config.ts and are never printed.
 */
import { artifacts, ethers, network } from "hardhat";

const ROLES = ["DEPLOYER", "PLAYER1", "PLAYER2"];

// Solidity appends CBOR metadata; its length is in the last 2 bytes. Strip it before comparing.
function stripMetadata(code: string): string {
  const hex = code.startsWith("0x") ? code.slice(2) : code;
  if (hex.length < 4) return hex;
  const metaLen = parseInt(hex.slice(-4), 16) * 2 + 4;
  return metaLen < hex.length ? hex.slice(0, hex.length - metaLen) : hex;
}

async function main() {
  if (network.name !== "sepolia") throw new Error("run with --network sepolia");
  const block = await ethers.provider.getBlockNumber();
  const fee = await ethers.provider.getFeeData();
  console.log(`block ${block}, gasPrice ${ethers.formatUnits(fee.gasPrice ?? 0n, "gwei")} gwei`);
  const signers = await ethers.getSigners();
  for (const [i, s] of signers.entries()) {
    const bal = await ethers.provider.getBalance(s.address);
    console.log(`${ROLES[i] ?? `signer${i}`} ${s.address} ${ethers.formatEther(bal)} ETH`);
  }
  const addr = process.env.MIDNIGHT_RUN_ADDRESS;
  if (addr) {
    const onchain = await ethers.provider.getCode(addr);
    const local = (await artifacts.readArtifact("MidnightRun")).deployedBytecode;
    const same = stripMetadata(onchain) === stripMetadata(local);
    const exact = onchain.toLowerCase() === local.toLowerCase();
    console.log(
      `MidnightRun ${addr}: code ${(onchain.length - 2) / 2} bytes; matches current artifact: ${same} (byte-exact incl. metadata: ${exact})`,
    );
    const game = await ethers.getContractAt("MidnightRun", addr);
    const next = Number(await game.nextGameId());
    console.log(`nextGameId: ${next}`);
    const STATUS = ["None", "Active", "Caught", "Escaped"];
    for (let id = 1; id < next; id++) {
      const g = await game.getGame(id);
      console.log(`game ${id}: ${STATUS[Number(g.status)]} at turn ${g.turn}, wardens ${g.wardens}`);
    }
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
