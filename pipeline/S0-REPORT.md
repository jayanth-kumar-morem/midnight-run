# S0 report: scaffold + API notes (Mon 14 Dec 2026)

**Status: done.** Contracts compile and the template tests pass, the frontend builds, `docs/API-NOTES.md` is written, and there is one local git commit. There is no remote and nothing was pushed or deployed.

## Commands run

```sh
# contracts/ (official template, its .git removed)
git clone --depth 1 https://github.com/zama-ai/fhevm-hardhat-template .tmp-template   # commit ec84e1a (4 May 2026), template v0.4.1
rsync -a --exclude .git .tmp-template/ contracts/ && rm -rf .tmp-template
cd contracts && npm install
npm install --save-dev dotenv@^16.6.1
npx hardhat compile      # Compiled 7 Solidity files (solc 0.8.27, cancun), typechain -> types/
npx hardhat test         # 3 passing, 1 pending (FHECounterSepolia runs only on --network sepolia)

# frontend/
npm create vite@9.4.1 frontend -- --template react-ts --no-interactive
cd frontend && npm install
npm install viem@2.58.13 wagmi@3.7.12 @tanstack/react-query@5.108.7 @zama-fhe/relayer-sdk@0.4.5
npm run build            # tsc -b && vite build: OK
npm run lint             # oxlint: OK
```

An API probe was also run: a throwaway `ApiProbe.sol` plus a mock test, deleted afterwards. It covered:
- bounded `randEuint8(16)` and `add`
- encrypted and scalar `shl`/`shr` on euint32
- `makePubliclyDecryptable`, then `fhevm.publicDecrypt`, then `FHE.checkSignatures` (valid proof accepted, tampered cleartext reverted)
- `externalEuint8` + `fromExternal`, then `userDecryptEuint`
- `fhevm.computeTransactionHCU`

**It passed.** Results are in `docs/API-NOTES.md` §10.

Sepolia config check: a throwaway script loaded `../private/.env` through the hardhat config. It printed only "3 accounts loaded" and three `true` checks that each derived address matches its `*_ADDRESS`. No key material was printed, and nothing went to the network.

## Versions (installed)

| package | version | where |
|---|---|---|
| @fhevm/solidity | 0.11.1 (latest on npm: 0.13.4) | contracts |
| @fhevm/hardhat-plugin | 0.4.2 (latest) | contracts |
| @fhevm/mock-utils | 0.4.2 | contracts |
| @zama-fhe/relayer-sdk | 0.4.1 (exact, pinned by the plugin's peer dependency) | contracts |
| @zama-fhe/relayer-sdk | 0.4.5 (latest 0.4.x) | frontend |
| hardhat | 2.28.6 | contracts |
| ethers | 6.16.0 | contracts |
| solc | 0.8.27 (evm cancun) | contracts |
| vite / react / typescript | 8.4.3 / 19.3.1 / ~7.0.2 | frontend |
| wagmi / viem / @tanstack/react-query | 3.7.12 / 2.58.13 / 5.108.7 | frontend |
| node / npm | 22.23.5 / 10.9.9 | – |

## Test summary

- `contracts`: `npx hardhat test` gives **3 passing, 1 pending** (`FHECounter` × 3 on the mock; `FHECounterSepolia` is skipped off Sepolia).
- `frontend`: `npm run build` succeeds. It emits `tfhe_bg.wasm` (4.7 MB) and `kms_lib_bg.wasm` (0.65 MB) as assets. There is a chunk-size warning (the relayer SDK chunk is 765 kB) and a harmless note that `node:worker_threads` from `ox` is externalized.

## Files added or changed

- `contracts/hardhat.config.ts`: the `sepolia` network reads keys only from `/Users/jay/o1/hackathons/zama-s5/private/.env`.
  - Loading uses `dotenv.config({ path, processEnv: privateEnv })`, into a private object rather than `process.env`.
  - Accounts are `[DEPLOYER, PLAYER1, PLAYER2]`; `namedAccounts` are deployer 0, player1 1, player2 2.
  - The RPC is `SEPOLIA_RPC_URL` from that file, or `https://ethereum-sepolia-rpc.publicnode.com` if absent.
  - `ETHERSCAN_API_KEY` comes from that file, or from hardhat vars.
- `frontend/src/lib/fhe.ts`: lazy `initSDK()` + `createInstance({ ...SepoliaConfig, network })`.
- `frontend/src/lib/wagmi.ts`: Sepolia with the injected connector.
- `frontend/src/App.tsx`: a placeholder with connect and "Init FHE" buttons.
- `frontend/vite.config.ts`: `optimizeDeps.exclude: ['@zama-fhe/relayer-sdk']`.
- Root files: `README.md` (placeholder), `.gitignore`, `LICENSE` (MIT, Jayanth Kumar), `shared/README.md`, `docs/API-NOTES.md`.

## Deviations and findings (please read)

1. **`@zama-fhe/relayer-sdk` is deprecated.** Its upstream README says maintenance ends 6 Nov 2026. The current docs (docs.zama.org) now document `@zama-fhe/sdk` 3.x / `@zama-fhe/react-sdk` instead.
   - I used relayer-sdk as instructed: the official template and the latest hardhat plugin still pin it.
   - **Risk for S1:** confirm that a real Sepolia `publicDecrypt` works through `https://relayer.testnet.zama.org`. If it doesn't, the fallback is to switch the frontend and scripts to `@zama-fhe/sdk`; Solidity is unaffected.
2. **`@fhevm/solidity` stays at the template's 0.11.1**, not the latest 0.13.4.
   - `@fhevm/hardhat-plugin@0.4.2` declares the peer dependency `@fhevm/solidity ^0.11.1`, which means `<0.12`.
   - The Sepolia ACL, Coprocessor and KMSVerifier addresses in `ZamaConfig.sol` are identical in 0.11.1 and 0.13.4.
   - Every API we need exists in 0.11.1.
3. **The frontend imports `@zama-fhe/relayer-sdk/web`, not `/bundle`.** In 0.4.5, `/bundle` only re-exports `window.relayerSDK` (the CDN UMD global). `/web` is real ESM and Vite bundles its WASM.
4. **The Sepolia config uses private keys, not a mnemonic.** The `.env` has no RPC URL, so it defaults to the publicnode Sepolia RPC. The template's Infura/MNEMONIC `sepolia` setup was replaced; `MNEMONIC` is kept for the local `hardhat`/`anvil` networks.
5. **Template files kept as they are**: `FHECounter`, its tests and tasks, `contracts/README.md`, and `contracts/LICENSE` (BSD-3-Clause-Clear, the template's own licence). The package name is still `fhevm-hardhat-template`. S1 can replace the example contract.
6. **The Vite template now ships TypeScript ~7.0 and oxlint** instead of ESLint. I kept them because the build is green.
7. **The docs examples have mistakes.** `oracle.md` reads `results.values[...]` and the relayer-sdk docs omit `await`. The installed types say `clearValues` and `Promise`; the notes follow the installed types.
8. The council's "unverified" items are now resolved, see API-NOTES for each:
   - bounded rand: the bound must be a power of 2
   - `checkSignatures(bytes32[], bytes, bytes)` is the real name
   - `externalEuint8` / `fromExternal` names are correct
   - the plugin does report HCU, via `fhevm.computeTransactionHCU`
   - the HCU limits are 20M global / 5M depth per tx
   - one public decrypt can cover up to 2048 bits

## Housekeeping

- No dev servers, hardhat nodes or other background processes were started. `vite build` and `hardhat test` ran in the foreground and exited.
- Nothing outside `build/` was modified, except throwaway files in `/tmp` for an `npm pack` version comparison and a check script; both were removed.
- git: `git init` with local `user.name` "Jayanth Kumar" and `user.email` `jayanth-kumar-morem@users.noreply.github.com`, one commit, no remote.
- `pipeline/PIDS`, `pipeline/SESSION` and `pipeline/*.log` are gitignored.
