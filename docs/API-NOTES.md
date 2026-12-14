# FHEVM API notes (verified, S0 — 14 Dec 2026)

How each item was verified:
- **[src]**: read from the installed package source in this repo (`contracts/node_modules/...` or `frontend/node_modules/...`), so it is exactly what we compile and bundle against.
- **[probe]**: exercised in a throwaway contract and test on the Hardhat mock (FHEVM plugin), which passed. The probe was deleted after the run; results are summarised in §10.
- **[docs]**: stated on the cited docs page (fetched 14 Dec 2026).

Pinned versions: `@fhevm/solidity` **0.11.1**, `@fhevm/hardhat-plugin` **0.4.2**, `@fhevm/mock-utils` **0.4.2**,
`@zama-fhe/relayer-sdk` **0.4.1** (in contracts/, pinned exactly by the plugin's peer dependency) and **0.4.5** (in frontend/), `hardhat` 2.28.6.
See §11 for why we did not move to the newer lines.

Docs root: https://docs.zama.org/protocol (the Solidity guides there are labelled v0.13; the API names below are unchanged in 0.11.1 unless noted).

---

## 1. Bounded random: `FHE.randEuint8(upperBound)`

```solidity
function randEuint8() internal returns (euint8);                    // FHE.sol L8706 [src]
function randEuint8(uint8 upperBound) internal returns (euint8);    // FHE.sol L8714 [src]
// "Generates a random encrypted 8-bit unsigned integer in the [0, upperBound) range.
//  The upperBound must be a power of 2."
function randEuint32(uint32 upperBound) internal returns (euint32); // L8744
```
- The bound **must be a power of 2**, and the result is in `[0, upperBound - 1]`. This is stated in both [src] and [docs].
- Random values can only be generated in a transaction, not in an `eth_call` [docs].
- The HCU table lists `randEuint8` at 23,000 HCU, non-scalar only. **The bounded variant has no separate row** [docs].
- Example (spawn in rows 2–3) [probe]:
```solidity
euint8 r   = FHE.randEuint8(16);                 // 0..15
euint8 amt = FHE.add(r, 16);                     // add(euint8, uint8) scalar overload (L5602)
euint32 p  = FHE.shl(FHE.asEuint32(1), amt);     // one-hot bit 16..31
```
Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/operations/random.md ;
https://docs.zama.org/protocol/solidity-guides/smart-contract/functions.md

## 2. Shifts on `euint32`, plus the related ops

```solidity
function shl(euint32 a, euint8 b) internal returns (euint32);   // encrypted amount, L7431 [src]
function shl(euint32 a, uint8 b)  internal returns (euint32);   // plaintext amount, L7444 [src]
function shr(euint32 a, euint8 b) internal returns (euint32);   // L7454
function shr(euint32 a, uint8 b)  internal returns (euint32);   // L7467
```
- **The shift amount is always `euint8` or `uint8`**, even for `euint32`. Docs: "the second operand will always be computed modulo the number of bits of the first operand". For `euint32` that means an amount of 32 behaves as 0, so don't rely on shifting a bit off the end. Mask first, for example `shl(and(pos, NOT_COL7), 1)` [docs + src].
- Cast integer literals explicitly to `uint8(1)` / `uint8(8)` to select the scalar overload.
- Other ops verified in the installed source:
  - `and(euint32, uint32)` (L6285), `or(euint32, uint32)` (L6305), `ne(euint32, uint32) -> ebool` (L6365), `eq(euint32, uint32)` (L6345)
  - `and(euint8, uint8)` (L5683), `ne(euint8, uint8)` (L5763)
  - `and/or(ebool, ebool)` (L146 / L159), `and/or(ebool, bool)` (L5502 / L5522), `not(ebool)` (L8361)
  - `select(ebool, euint32, euint32) -> euint32` (L7851)
  - `asEuint32(uint32)` trivial encrypt (L8588), `asEuint32(euint8)` cast (L8077)
- Example (flee-step candidate + random choice) [probe]:
```solidity
euint8 r  = FHE.randEuint8();
ebool  b0 = FHE.ne(FHE.and(r, uint8(1)), 0);
euint32 e = FHE.shl(FHE.and(pos, uint32(0x7F7F7F7F)), uint8(1));   // move East, col 7 masked
pos = FHE.select(b0, e, pos);
```
Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/operations.md

## 3. Encrypted input: `externalEuint8` + `FHE.fromExternal`

```solidity
import {FHE, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
function fromExternal(externalEuint8 inputHandle, bytes memory inputProof) internal returns (euint8); // L8520 [src]

function moveFugitive(uint256 id, externalEuint8 dir, bytes calldata inputProof) external {
    euint8 d = FHE.fromExternal(dir, inputProof);   // [probe]
    ...
}
```
- `externalEuint8` is `bytes32`, from `encrypted-types/EncryptedTypes.sol` L109 [src].
- Client side, the same API works in the relayer SDK and in the Hardhat plugin [src + probe]:
```ts
const enc = await instance.createEncryptedInput(contractAddress, userAddress).add8(3).encrypt();
// enc: { handles: Uint8Array[] /*32 bytes each*/, inputProof: Uint8Array }
await contract.moveFugitive(id, enc.handles[0], enc.inputProof);
```
- The input is bound to `(contractAddress, userAddress)`, so `msg.sender` must be the `userAddress` the input was built for.

Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/inputs.md ;
https://raw.githubusercontent.com/zama-ai/relayer-sdk/main/docs/input.md

## 4. ACL: `FHE.allowThis`, `FHE.allow`, …

From the installed 0.11.1 source, `euint32` overloads (L9009–L9060). Every encrypted type has the same set [src]:
```solidity
function allowThis(euint32 value) internal returns (euint32);
function allow(euint32 value, address account) internal returns (euint32);
function allowTransient(euint32 value, address account) internal returns (euint32);
function isSenderAllowed(euint32 value) internal view returns (bool);
function makePubliclyDecryptable(euint32 value) internal returns (euint32);
function isPubliclyDecryptable(euint32 value) internal view returns (bool);
```
- **Every FHE op creates a new handle.** Call `FHE.allowThis(h)` on every new handle stored for later txs. In PvP, re-grant `FHE.allow(pos, fugitive)` each time too.
- Solo plan: `allowThis` only, with no `FHE.allow` to any address.
- Docs conflict: `functions.md` shows `makePubliclyDecryptable` returning `T`, while `oracle.md` shows it returning nothing. **The installed 0.11.1 returns `T`.** Ignoring the return value is fine either way.

Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/acl.md ;
https://docs.zama.org/protocol/solidity-guides/smart-contract/functions.md

## 5. `FHE.makePubliclyDecryptable`

```solidity
FHE.makePubliclyDecryptable(pos);      // anyone can now public-decrypt this exact handle
FHE.makePubliclyDecryptable(caught);
```
- This is an ACL flag on the **handle**. A later op on `pos` gives a new handle that is **not** public. That is exactly what surfacing on turns 3/6/9 needs.
- Verified in the probe: after `makePubliclyDecryptable`, `publicDecrypt` succeeds for that handle.
- There is no oracle callback. Today's flow has three steps: mark the handle onchain, decrypt via the relayer offchain, then verify with `FHE.checkSignatures` onchain (§6, §7).

Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/oracle.md (page titled "Public Decryption")

## 6. Relayer SDK public decrypt (offchain)

```ts
// @zama-fhe/relayer-sdk/web  (lib/web.d.ts L710, L1245) [src]
publicDecrypt(handles: (string | Uint8Array)[], options?: { timeout?: number; signal?: AbortSignal;
              onProgress?: (a) => void }): Promise<PublicDecryptResults>;

type PublicDecryptResults = Readonly<{
  clearValues: Readonly<Record<`0x${string}`, bigint | boolean | `0x${string}`>>; // keyed by handle hex
  abiEncodedClearValues: `0x${string}`;  // abi.encode(v0, v1, ...) in the SAME order as `handles`
  decryptionProof: `0x${string}`;        // KMS signatures + metadata
}>;
```
Example [probe] (`fhevm.publicDecrypt` in the Hardhat plugin has the same signature and return shape):
```ts
const res = await instance.publicDecrypt([posHandle, caughtHandle]);
res.clearValues[posHandle]      // -> 1048576n  (euint32 -> bigint)
res.clearValues[caughtHandle]   // -> true      (ebool  -> boolean)
await game.resolve(id, res.abiEncodedClearValues, res.decryptionProof);
```
- In the probe, `abiEncodedClearValues` for `[euint32, ebool]` was two 32-byte words, `(uint32, bool)`, in handle order.
- Limit: "The total bit length of all ciphertexts being decrypted in a single request must not exceed **2048 bits**". That is 64 × euint32, so all 11 trail handles fit in one call.
- The docs example reads `results.values[...]`. **The real field is `clearValues`.**

Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/oracle.md ;
https://raw.githubusercontent.com/zama-ai/relayer-sdk/main/docs/public-decryption.md

## 7. Onchain verification: `FHE.checkSignatures`

```solidity
// FHE.sol L9495 [src]
function checkSignatures(bytes32[] memory handlesList, bytes memory abiEncodedCleartexts, bytes memory decryptionProof) internal;
//   reverts InvalidKMSSignatures() (L71); emits PublicDecryptionVerified(bytes32[] handlesList, bytes abiEncodedCleartexts) (L77)
function isPublicDecryptionResultValid(bytes32[] memory, bytes memory, bytes memory) internal view returns (bool); // view variant; prefer checkSignatures
function toBytes32(euint32 value) internal pure returns (bytes32);   // L9745 (also ebool L9724, ...)
```
Pattern [probe, passed, and a tampered cleartext reverted]:
```solidity
function resolve(uint256 id, bytes calldata cleartexts, bytes calldata proof) external {
    Game storage g = games[id];
    bytes32[] memory h = new bytes32[](2);
    h[0] = FHE.toBytes32(g.pos);            // handles taken FROM STORAGE, never from calldata
    h[1] = FHE.toBytes32(g.caught);
    FHE.checkSignatures(h, cleartexts, proof);              // reverts if forged, stale or reordered
    (uint32 p, bool c) = abi.decode(cleartexts, (uint32, bool));   // same order as h
}
```
- **Encoding.** Handles are `bytes32` values, built with `FHE.toBytes32(x)`. Cleartexts are `abi.encode(v0, v1, …)` in exactly the handle order: euint32 → `uint32`, ebool → `bool`, euint8 → `uint8`. The proof is tied to that order.
- **Replay protection is the caller's job**, per the docs. Use per-game, per-turn state, for example "already resolved for turn N".

Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/oracle.md

## 8. User decryption (EIP-712)

Relayer SDK [src: `lib/web.d.ts` L707–L711, L1136]:
```ts
generateKeypair(): { publicKey: string; privateKey: string };
createEIP712(publicKey: string, contractAddresses: string[], startTimestamp: number, durationDays: number): KmsUserDecryptEIP712Type;
//   { domain, types: { EIP712Domain, UserDecryptRequestVerification }, primaryType: 'UserDecryptRequestVerification', message }
userDecrypt(handles: { handle: Uint8Array | string; contractAddress: string }[], privateKey: string, publicKey: string,
            signature: string, contractAddresses: string[], userAddress: string,
            startTimestamp: number, durationDays: number, options?): Promise<Record<`0x${string}`, bigint | boolean | `0x${string}`>>;
```
Flow (docs, adapted for viem):
```ts
const kp = instance.generateKeypair();
const start = Math.floor(Date.now() / 1000), days = 1;
const eip712 = instance.createEIP712(kp.publicKey, [gameAddress], start, days);
const signature = await walletClient.signTypedData({
  account, domain: eip712.domain, primaryType: 'UserDecryptRequestVerification',
  types: { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification }, message: eip712.message });
const out = await instance.userDecrypt([{ handle: posHandle, contractAddress: gameAddress }],
  kp.privateKey, kp.publicKey, signature.replace('0x', ''), [gameAddress], account.address, start, days);
const pos = out[posHandle];  // bigint
```
- Both the user **and** the contract must be allowed on the handle (`allowThis` + `allow(h, user)`).
- The keypair and signature are valid for `durationDays` across all handles of the listed contracts. **Session reuse looks possible from the signature fields; it has not been tested yet.** Test it in S2/S4.
- In tests, the Hardhat plugin wraps all of this [probe]: `await fhevm.userDecryptEuint(FhevmType.euint8, handle, contractAddress, signer)`.

Docs: https://raw.githubusercontent.com/zama-ai/relayer-sdk/main/docs/user-decryption.md ;
https://docs.zama.org/protocol/solidity-guides/development-guide/hardhat/write_test.md

## 9. Configuration: what to inherit, and the frontend instance

Solidity [src: `@fhevm/solidity/config/ZamaConfig.sol`]:
```solidity
import {FHE, ebool, euint8, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
contract MidnightRun is ZamaEthereumConfig { ... }
```
- There is **no `SepoliaConfig` contract** any more. `ZamaEthereumConfig`'s constructor calls `FHE.setCoprocessor(...)`, choosing by `block.chainid`: 1, 11155111 (Sepolia) or 31337 (mock).
- Sepolia addresses:
  - ACL `0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D`
  - Coprocessor `0x92C920834Ec8941d2C77D188936E1f7A6f49c127`
  - KMSVerifier `0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A`
  - These are identical in 0.11.1 and the latest 0.13.4.

Frontend [src: relayer-sdk 0.4.5 `lib/web.js` L31758+; `frontend/src/lib/fhe.ts`]:
```ts
import { initSDK, createInstance, SepoliaConfig } from '@zama-fhe/relayer-sdk/web';
await initSDK();                                                     // loads tfhe + kms WASM
const instance = await createInstance({ ...SepoliaConfig, network: window.ethereum }); // `network` is mandatory
```
- `SepoliaConfig` has `relayerUrl: 'https://relayer.testnet.zama.org'`, `chainId: 11155111` and `gatewayChainId: 10901`. Its ACL and KMS addresses match the Solidity config. The testnet relayer needs no API key [docs].
- **Use `/web`, not `/bundle`, with Vite.** `/bundle` only re-exports `window.relayerSDK` and needs the UMD script from the CDN. `/web` is real ESM: Vite emits `tfhe_bg.wasm` and `kms_lib_bg.wasm` as assets, and `vite.config.ts` excludes the SDK from `optimizeDeps`.
- Multi-threaded WASM needs `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` [docs, new-SDK quick start]. (The SDK imports `wasm-feature-detect` `threads`, which suggests single-thread fallback without these headers. **Not yet tested**; check in S3.)

Docs: https://docs.zama.org/protocol/solidity-guides/smart-contract/configure.md ;
https://raw.githubusercontent.com/zama-ai/relayer-sdk/main/docs/initialization.md ;
https://raw.githubusercontent.com/zama-ai/relayer-sdk/main/docs/webapp.md

## 10. HCU limits and how to measure them

**Limits** [src: `@fhevm/host-contracts/contracts/HCULimit.sol` L50/L54; docs]:
- `MAX_HOMOMORPHIC_COMPUTE_UNITS_PER_TX = 20_000_000`, the global HCU per tx.
- `MAX_HOMOMORPHIC_COMPUTE_UNITS_DEPTH_PER_TX = 5_000_000`, the sequential depth per tx.
- Docs: "HCU limit of 20,000,000 per transaction and an HCU depth limit of 5,000,000 per transaction".

**Selected per-op costs**, HCU as scalar / non-scalar [docs]:

| op | euint8 | euint32 | ebool |
|---|---|---|---|
| shl | 32,000 / 92,000 | 32,000 / 162,000 | – |
| shr | 32,000 / 91,000 | 32,000 / 163,000 | – |
| and | 31,000 / 31,000 | 32,000 / 32,000 | 22,000 / 25,000 |
| ne | 55,000 / 55,000 | 83,000 / 85,000 | – |
| select | – / 55,000 | – / 55,000 | – / 55,000 |
| rand | – / 23,000 | – / 24,000 | – / 19,000 |

Casts and trivial encryption cost 32 each. A scalar shift is about 5× cheaper than an encrypted shift on euint32. The bounded rand cost is not listed.

**Measuring in tests** [src: `@fhevm/hardhat-plugin/_types/types.d.ts` L12; probe]:
```ts
import { fhevm } from "hardhat";
const rc = await (await game.moveWardens(id, to)).wait();
const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(rc!);
// FhevmTransactionHCUInfo = { transactionHash, globalHCU, maxHCUDepth, HCUDepthByHandle }
expect(globalHCU).to.be.lt(20_000_000); expect(maxHCUDepth).to.be.lt(5_000_000);
```
Probe readings, **mock only**, for sanity:
- `spawn`: 1 bounded rand, 1 add, 1 cast, 1 encrypted shl, 2 scalar and, 1 scalar shl, 1 scalar shr, 1 ne. Result: globalHCU 480,064, depth 480,032, gas 305,360.
- `stepRandom`: 1 rand, 1 and, 1 ne, 1 and, 1 shl, 1 select. Result: globalHCU 228,000, depth 164,000.

These numbers come from the plugin's cost model and say nothing about Sepolia. Quote them only as "mock-measured".

Docs: https://docs.zama.org/protocol/solidity-guides/development-guide/hcu.md

## 11. Versions, deprecations and gotchas

- The **`@zama-fhe/relayer-sdk` is deprecated.** Its README says "Please migrate to the Zama SDK" and that it "will no longer be maintained from 6 November 2026". The successor is `@zama-fhe/sdk` (3.9.2) / `@zama-fhe/react-sdk`, which uses `sdk.decryption.decryptPublicValues(...)` and permits.
  - We keep relayer-sdk because the task asks for it, and because the official Hardhat template and `@fhevm/hardhat-plugin@0.4.2` (latest) pin it, at exactly 0.4.1.
  - The frontend uses 0.4.5, the latest 0.4.x.
  - **Risk:** the testnet relayer could drop the legacy API. S1 must confirm a real Sepolia `publicDecrypt` works. If it doesn't, switch the frontend to `@zama-fhe/sdk`. The contract side is unaffected.
  - Sources: https://github.com/zama-ai/relayer-sdk ; https://docs.zama.org/protocol/sdk/getting-started/quick-start.md
- **`@fhevm/solidity` 0.13.4 is the latest; we use 0.11.1.** The plugin's peer dependency is `^0.11.1`, which for 0.x means `<0.12`. The Sepolia host addresses are identical, and every function used here exists in 0.11.1.
- **You can't branch or revert on an `ebool`.** `ebool` is `type ebool is bytes32` (encrypted-types L4), with no conversion to `bool`. Use `FHE.select`.
- `FHE.rand*` must run in a transaction, not an `eth_call` [docs]. Spawn and steps happen in txs.

## 12. S1 findings (14 Dec 2026)

- **The legacy relayer SDK still works on Sepolia.** `publicDecrypt` through `https://relayer.testnet.zama.org` succeeded with both 0.4.1 and 0.4.5. 0.4.5 logs a "`createInstance` is deprecated" warning. The KMS proof verified against the Sepolia KMSVerifier. Details are in `docs/sepolia-run.md`. No switch to `@zama-fhe/sdk` is needed for now.
- **You can check a proof without deploying anything.** `KMSVerifier.verifyDecryptionEIP712KMSSignatures(bytes32[] handles, bytes abiEncodedClearValues, bytes proof) returns (bool)` can be `eth_call`ed, and it reverts on a tampered cleartext. `scripts/relayer-check.ts` does this.
- **Hardhat scripts need a node for the plugin's CLI API.** `fhevm.initializeCLIApi()` only supports `--network localhost` (a running `npx hardhat node`) or `--network sepolia`, not the in-process `hardhat` network. Tests don't need it.
- **The mock debugger reads cleartexts without ACL.** `fhevm.debugger.decryptEuint(FhevmType.euint32, handle)` and `fhevm.debugger.decryptEbool(handle)` let tests check hidden state while the contract grants no address access.
- **ACL checks in tests**: take `ACLAddress` from `fhevm.getCoprocessorConfig(contractAddress)`, then call `isAllowed(bytes32 handle, address account)` and `isAllowedForDecryption(bytes32 handle)` (ACL.sol L441 / L450).
- **MidnightRun on the mock** (`computeTransactionHCU`):
  - `startSolo`: 269,096 global HCU, 269,032 depth.
  - Solo `moveWardens` (41 FHE ops): 1,817,000 global HCU (9.1% of 20M) and 674,000 depth (13.5% of 5M).

## 13. S2 findings (14 Dec 2026)

- **`FHE.eq(euint8, uint8)` works as the PvP direction matcher.** It is the scalar overload (FHE.sol L5743). An unknown direction value matches no candidate, so it becomes a stay.
- **`FHE.allow(pos, fugitive)` must be re-granted on every new handle.** Each `select` result is a new handle. `MidnightRun._grant` does this on every write.
- **Encrypted-input calldata varies in gas** (4 gas per zero byte, 16 per non-zero byte). Execution gas does not vary. Tests compare `gasUsed - calldataGas` when they check that illegal and legal PvP moves are indistinguishable.
- **`fhevm.publicDecrypt` accepts many handles in one call.** The mock decrypted the 8–11 trail handles together. The relayer's documented limit is 2048 bits per request, about 64 × euint32.
- **Mock HCU after the S2 bot step (3 passes):**
  - solo `moveWardens`: 2,388,000 global / 894,000 depth
  - PvP `timeoutStep`: 2,249,000 / 894,000
  - PvP `moveFugitive`: 1,311,000 / 479,000
  - PvP `moveWardens`: 139,000 / 139,000
  - `resolve`: 0 HCU (ACL and signature checks only)
