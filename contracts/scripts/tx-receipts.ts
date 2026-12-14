/**
 * Read-only: prints a markdown table (function, tx, status, gas used, effective gas price, block) for tx hashes.
 *
 * Usage: TX_HASHES=0xabc,0xdef npx hardhat run scripts/tx-receipts.ts --network sepolia
 */
import { ethers } from "hardhat";

async function main() {
  const hashes = (process.env.TX_HASHES ?? "").split(",").filter(Boolean);
  const iface = (await ethers.getContractFactory("MidnightRun")).interface;
  console.log("| call | tx | status | gas used | gas price (gwei) | block |");
  console.log("|---|---|---|---|---|---|");
  let total = 0n;
  for (const h of hashes) {
    const [tx, rc] = await Promise.all([ethers.provider.getTransaction(h), ethers.provider.getTransactionReceipt(h)]);
    if (!tx || !rc) {
      console.log(`| ? | ${h} | not found | | | |`);
      continue;
    }
    const call = iface.parseTransaction({ data: tx.data, value: tx.value });
    const args = call?.name === "moveWardens" ? ` [${(call.args[1] as bigint[]).join(",")}]` : "";
    total += rc.gasUsed * rc.gasPrice;
    console.log(
      `| ${call?.name ?? tx.data.slice(0, 10)}${args} | [${h.slice(0, 10)}…](https://sepolia.etherscan.io/tx/${h}) | ${
        rc.status === 1 ? "ok" : "reverted"
      } | ${rc.gasUsed} | ${ethers.formatUnits(rc.gasPrice, "gwei")} | ${rc.blockNumber} |`,
    );
  }
  console.log(`\ntotal fee: ${ethers.formatEther(total)} ETH`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
