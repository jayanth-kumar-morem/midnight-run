import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import "@typechain/hardhat";
import "hardhat-deploy";
import "hardhat-gas-reporter";
import type { HardhatUserConfig } from "hardhat/config";
import { vars } from "hardhat/config";
import "solidity-coverage";
import * as dotenv from "dotenv";

import "./tasks/accounts";
import "./tasks/FHECounter";

// Secrets are loaded ONLY from the private env file outside the repo. Never log these values.
// Expected keys: DEPLOYER_PRIVATE_KEY, PLAYER1_PRIVATE_KEY, PLAYER2_PRIVATE_KEY (+ optional SEPOLIA_RPC_URL, ETHERSCAN_API_KEY).
const PRIVATE_ENV_PATH = "/Users/jay/o1/hackathons/zama-s5/private/.env";
const privateEnv: Record<string, string> = {};
dotenv.config({ path: PRIVATE_ENV_PATH, processEnv: privateEnv });

const MNEMONIC: string = vars.get("MNEMONIC", "test test test test test test test test test test test junk");
const SEPOLIA_RPC_URL: string = privateEnv.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const ETHERSCAN_API_KEY: string = privateEnv.ETHERSCAN_API_KEY || vars.get("ETHERSCAN_API_KEY", "");

function normalizeKey(k: string | undefined): string | undefined {
  if (!k) return undefined;
  const t = k.trim();
  return t.startsWith("0x") ? t : `0x${t}`;
}
// Order matters: index 0 = deployer, 1 = player1, 2 = player2.
const sepoliaAccounts: string[] = [
  privateEnv.DEPLOYER_PRIVATE_KEY,
  privateEnv.PLAYER1_PRIVATE_KEY,
  privateEnv.PLAYER2_PRIVATE_KEY,
]
  .map(normalizeKey)
  .filter((k): k is string => k !== undefined);

const config: HardhatUserConfig = {
  defaultNetwork: "hardhat",
  namedAccounts: {
    deployer: 0,
    player1: 1,
    player2: 2,
  },
  etherscan: {
    apiKey: {
      sepolia: ETHERSCAN_API_KEY,
    },
  },
  gasReporter: {
    currency: "USD",
    enabled: process.env.REPORT_GAS ? true : false,
    excludeContracts: [],
  },
  networks: {
    hardhat: {
      accounts: {
        mnemonic: MNEMONIC,
      },
      chainId: 31337,
    },
    anvil: {
      accounts: {
        mnemonic: MNEMONIC,
        path: "m/44'/60'/0'/0/",
        count: 10,
      },
      chainId: 31337,
      url: "http://localhost:8545",
    },
    sepolia: {
      accounts: sepoliaAccounts,
      chainId: 11155111,
      url: SEPOLIA_RPC_URL,
    },
  },
  paths: {
    artifacts: "./artifacts",
    cache: "./cache",
    sources: "./contracts",
    tests: "./test",
  },
  solidity: {
    version: "0.8.27",
    settings: {
      metadata: {
        // Not including the metadata hash
        // https://github.com/paulrberg/hardhat-template/issues/31
        bytecodeHash: "none",
      },
      // Disable the optimizer when debugging
      // https://hardhat.org/hardhat-network/#solidity-optimizer-support
      optimizer: {
        enabled: true,
        runs: 800,
      },
      evmVersion: "cancun",
    },
  },
  typechain: {
    outDir: "types",
    target: "ethers-v6",
  },
};

export default config;
