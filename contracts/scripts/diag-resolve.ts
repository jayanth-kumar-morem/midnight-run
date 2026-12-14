/**
 * Read-only diagnosis of resolve() on Sepolia: decrypts a game's caught handle through the relayer and compares
 * isCaughtProofValid (FHE.isPublicDecryptionResultValid) with a static call of resolve (FHE.checkSignatures).
 * Sends no transaction.
 *
 * Usage: MIDNIGHT_RUN_ADDRESS=0x... GAME_ID=3 npx hardhat run scripts/diag-resolve.ts --network sepolia
 */
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { ethers, fhevm, network } from "hardhat";

async function main() {
  await fhevm.initializeCLIApi();
  const addr = process.env.MIDNIGHT_RUN_ADDRESS!;
  const id = BigInt(process.env.GAME_ID!);
  const signers = await ethers.getSigners();
  const player = signers[Number(process.env.E2E_PLAYER ?? 1)];
  const game = await ethers.getContractAt("MidnightRun", addr);
  const info = await game.getGame(id);
  console.log(`game ${id}: status ${info.status} turn ${info.turn} pawns [${info.pawns.join(",")}]`);
  const h = await game.caughtHandle(id);
  const inst = await createInstance({ ...SepoliaConfig, network: (network.config as { url: string }).url });
  const res = await inst.publicDecrypt([h]);
  console.log(
    `caught=${String(res.clearValues[h as `0x${string}`])}; proof ${(res.decryptionProof.length - 2) / 2} bytes`,
  );
  const [valid, caught] = await game.isCaughtProofValid(id, res.abiEncodedClearValues, res.decryptionProof);
  console.log(`isCaughtProofValid: valid=${valid} caught=${caught}`);
  try {
    await game.connect(player).resolve.staticCall(id, res.abiEncodedClearValues, res.decryptionProof);
    console.log("resolve.staticCall: OK");
  } catch (e) {
    console.log(`resolve.staticCall reverted: ${(e as Error).message.slice(0, 300)}`);
  }
  // Same static call through a raw eth_call, bypassing any plugin wrapping of contract calls.
  const data = game.interface.encodeFunctionData("resolve", [id, res.abiEncodedClearValues, res.decryptionProof]);
  try {
    await ethers.provider.call({ to: addr, from: player.address, data });
    console.log("raw eth_call resolve: OK");
  } catch (e) {
    const err = e as { data?: string; message: string };
    console.log(`raw eth_call resolve reverted: data=${err.data ?? "?"} msg=${err.message.slice(0, 200)}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
