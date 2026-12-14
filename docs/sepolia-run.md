# Sepolia runs

Measured on Sepolia; wall-clock times include RPC polling.

## Status (S2, 14 Dec 2026): still NEEDS_FUNDING

At S2 (Sepolia block ~12335678) all three wallets still held 0 ETH. `scripts/e2e-sepolia.ts` stopped at its balance
check (needs >= 0.02 ETH) and sent nothing. Once the deployer is funded, run both scripts in this order:

```sh
cd contracts
npx hardhat run scripts/spike-sepolia.ts --network sepolia   # S1 spike: start + 2 turns + caught decrypt
npx hardhat run scripts/e2e-sepolia.ts --network sepolia     # S2: full solo round, resolve, trail replay
```

Local dry run of `e2e-sepolia.ts` against a `npx hardhat node` (FHEVM mock), measured on the mock, not on Sepolia:
- The Wardens play belief-greedy from public data only.
- Outcome: game 1 caught on turn 7; surfacings on turns 3 (cell 25) and 6 (cell 24).
- `resolve` (`FHE.checkSignatures`) succeeded, and the 8-handle trail `[19,18,26,25,24,24,24,24]` was decrypted in one call.
- All 7 replay checks passed.
- Gas:
  - deploy: 3,273,704
  - startSolo: 324,048
  - moveWardens: 785,876–786,238 (814,827–814,844 on surfacing turns)
  - resolve with an 8-entry trail: 331,280

## Status (S1, 14 Dec 2026): NEEDS_FUNDING

The DEPLOYER, PLAYER1 and PLAYER2 wallets hold 0 Sepolia ETH, so `scripts/spike-sepolia.ts` stopped at its balance
check and sent no transactions. Once the deployer is funded (>= 0.01 ETH), run:

```sh
cd contracts && npx hardhat run scripts/spike-sepolia.ts --network sepolia
```

The script appends its results (contract address, tx hashes, gas, decrypt latency, onchain proof check) below.
Its logic was dry-run end to end against a local `npx hardhat node` (FHEVM mock):
- deploy: 2,329,972 gas
- startSolo: 296,617 gas
- each moveWardens: 612,404 gas
- the mock public decrypt verified, and a forged cleartext reverted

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
is still to be measured.
