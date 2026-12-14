/**
 * Read-only Sepolia check of the (deprecated) @zama-fhe/relayer-sdk public-decryption path. Needs no funds/keys.
 *
 * 1. Find a handle some contract recently made publicly decryptable (ACL `AllowedForDecryption` logs).
 * 2. Public-decrypt it through the testnet relayer with @zama-fhe/relayer-sdk (createInstance + publicDecrypt).
 * 3. Verify the KMS decryption proof against the Sepolia KMSVerifier with an eth_call (what FHE.checkSignatures
 *    does onchain), and check that a tampered cleartext is rejected.
 *
 * Usage: npx hardhat run scripts/relayer-check.ts --network sepolia
 */
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import type { EventLog } from "ethers";
import { ethers, network } from "hardhat";

const ACL = SepoliaConfig.aclContractAddress;
const KMS_VERIFIER = SepoliaConfig.kmsContractAddress;

async function main() {
  if (network.name !== "sepolia") throw new Error("run with --network sepolia");
  const rpcUrl = (network.config as { url: string }).url;
  const provider = ethers.provider;
  const head = (await provider.getBlockNumber()) - 3; // stay behind load-balanced RPC lag
  console.log(`sepolia head block ${head}`);

  // 1. Recent AllowedForDecryption events (scan backwards in chunks to respect RPC log-range limits).
  const acl = new ethers.Contract(
    ACL,
    ["event AllowedForDecryption(address indexed caller, bytes32[] handlesList)"],
    provider,
  );
  let handle: string | undefined;
  let source: string | undefined;
  const CHUNK = 5_000;
  for (let to = head; to > head - 100_000 && !handle; to -= CHUNK) {
    const from = Math.max(0, to - CHUNK + 1);
    const logs = await acl.queryFilter(acl.filters.AllowedForDecryption(), from, to);
    for (let i = logs.length - 1; i >= 0 && !handle; i--) {
      const l = logs[i] as EventLog;
      const list = l.args.handlesList as string[];
      if (list.length > 0) {
        handle = list[0];
        source = `caller ${l.args.caller} block ${l.blockNumber} tx ${l.transactionHash}`;
      }
    }
  }
  if (!handle) throw new Error("no AllowedForDecryption events found in the last 100k blocks");
  console.log(`handle ${handle}\n  from ${source}`);

  // 2. Public decrypt via the relayer SDK.
  const t0 = Date.now();
  const instance = await createInstance({ ...SepoliaConfig, network: rpcUrl });
  const tInit = Date.now() - t0;
  const t1 = Date.now();
  const res = await instance.publicDecrypt([handle]);
  const tDecrypt = Date.now() - t1;
  console.log(`createInstance ${tInit} ms, publicDecrypt ${tDecrypt} ms`);
  console.log(`result keys: ${Object.keys(res).join(", ")}`);
  console.log(`clear value: ${String(res.clearValues[handle as `0x${string}`])}`);
  console.log(`proof bytes: ${(res.decryptionProof.length - 2) / 2}`);

  // 3. Verify the proof against the Sepolia KMSVerifier (eth_call; no tx sent).
  const kms = new ethers.Contract(
    KMS_VERIFIER,
    ["function verifyDecryptionEIP712KMSSignatures(bytes32[],bytes,bytes) returns (bool)"],
    provider,
  );
  const ok = await kms.verifyDecryptionEIP712KMSSignatures.staticCall(
    [handle],
    res.abiEncodedClearValues,
    res.decryptionProof,
  );
  console.log(`KMSVerifier.verifyDecryptionEIP712KMSSignatures(valid result) = ${ok}`);

  const raw = BigInt(res.abiEncodedClearValues);
  const tampered = ethers.zeroPadValue(ethers.toBeHex(raw ^ 1n), 32);
  const bad = await kms.verifyDecryptionEIP712KMSSignatures.staticCall([handle], tampered, res.decryptionProof).then(
    (v: boolean) => v,
    (e: Error) => `reverted (${e.message.slice(0, 80)})`,
  );
  console.log(`KMSVerifier.verifyDecryptionEIP712KMSSignatures(tampered)     = ${bad}`);
  if (ok !== true) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
