/**
 * Read-only: finds the creation tx of a contract deployed by the DEPLOYER signer (no Etherscan API needed).
 * Matches the deployer nonce that yields the address, binary-searches the block where the code appears
 * (needs an RPC that serves historical eth_getCode), then scans that block for the deployer's creation tx.
 *
 * Usage: MIDNIGHT_RUN_ADDRESS=0x... FROM_BLOCK=12330000 npx hardhat run scripts/find-deploy-tx.ts --network sepolia
 *        MIDNIGHT_RUN_ADDRESS=0x... ANCHOR_TX=0x<a later tx> ...   (scan block bodies backwards; no archive state needed)
 */
import { ethers } from "hardhat";

async function main() {
  const addr = ethers.getAddress(process.env.MIDNIGHT_RUN_ADDRESS!);
  const [deployer] = await ethers.getSigners();
  const p = ethers.provider;
  const nonceNow = await p.getTransactionCount(deployer.address);
  let nonce = -1;
  for (let n = 0; n < nonceNow; n++)
    if (ethers.getCreateAddress({ from: deployer.address, nonce: n }) === addr) nonce = n;
  console.log(`deployer ${deployer.address}: creation nonce ${nonce} (current nonce ${nonceNow})`);
  if (nonce < 0) throw new Error("address was not created by the deployer");

  const match = (b: Awaited<ReturnType<typeof p.getBlock>>) =>
    b?.prefetchedTransactions.find((t) => t.from === deployer.address && t.to === null && t.nonce === nonce);
  let lo: number;
  let tx;
  if (process.env.ANCHOR_TX) {
    // RPCs without archive state: scan block bodies backwards from a later tx by the same deployer.
    const anchor = (await p.getTransactionReceipt(process.env.ANCHOR_TX))!;
    for (lo = anchor.blockNumber; lo > anchor.blockNumber - 200 && !tx; lo--) tx = match(await p.getBlock(lo, true));
    lo++;
  } else {
    lo = Number(process.env.FROM_BLOCK ?? 0);
    let hi = await p.getBlockNumber();
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const code = await p.getCode(addr, mid);
      if (code === "0x") lo = mid + 1;
      else hi = mid;
    }
    tx = match(await p.getBlock(lo, true));
  }
  if (!tx) throw new Error(`no creation tx from the deployer found (last block checked ${lo})`);
  const block = await p.getBlock(lo);
  const rc = (await p.getTransactionReceipt(tx.hash))!;
  console.log(
    `creation tx ${tx.hash} block ${lo} (${new Date(block!.timestamp * 1000).toISOString()}) gasUsed ${rc.gasUsed} gasPrice ${ethers.formatUnits(rc.gasPrice, "gwei")} gwei fee ${ethers.formatEther(rc.gasUsed * rc.gasPrice)} ETH status ${rc.status}`,
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
