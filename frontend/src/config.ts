// Single source of chain/contract configuration for the frontend.
// Override with Vite env vars (e.g. in frontend/.env.local, never committed):
//   VITE_NETWORK=sepolia|localhost
//   VITE_MIDNIGHT_RUN_ADDRESS=0x...
//   VITE_SEPOLIA_RPC_URL=https://...
//   VITE_LOCAL_RPC_URL=http://127.0.0.1:8545
// No private keys ever live here or anywhere in the frontend.

import type { Address } from 'viem'

export type NetworkKey = 'sepolia' | 'localhost'

/**
 * PLACEHOLDER — the Sepolia deployment has not happened yet (wallets unfunded at S3).
 * After `npx hardhat run scripts/e2e-sepolia.ts --network sepolia` (or a deploy), paste the address here
 * or set VITE_MIDNIGHT_RUN_ADDRESS.
 */
export const SEPOLIA_MIDNIGHT_RUN_ADDRESS: Address | null = null

/** First contract deployed by account #0 on a fresh `npx hardhat node` (hardhat-deploy runs deploy/deploy.ts). */
export const LOCAL_MIDNIGHT_RUN_ADDRESS: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3'

const env = import.meta.env

export const NETWORK: NetworkKey = env.VITE_NETWORK === 'localhost' ? 'localhost' : 'sepolia'

export const CHAINS = {
  sepolia: {
    id: 11155111,
    name: 'Sepolia',
    rpcUrl: (env.VITE_SEPOLIA_RPC_URL as string | undefined) ?? 'https://ethereum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.etherscan.io',
  },
  localhost: {
    id: 31337,
    name: 'Local Hardhat (FHEVM mock)',
    rpcUrl: (env.VITE_LOCAL_RPC_URL as string | undefined) ?? 'http://127.0.0.1:8545',
    explorer: null,
  },
} as const

export const CHAIN = CHAINS[NETWORK]

function parseAddress(v: unknown): Address | null {
  return typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as Address) : null
}

export const MIDNIGHT_RUN_ADDRESS: Address | null =
  parseAddress(env.VITE_MIDNIGHT_RUN_ADDRESS) ??
  (NETWORK === 'localhost' ? LOCAL_MIDNIGHT_RUN_ADDRESS : SEPOLIA_MIDNIGHT_RUN_ADDRESS)

/** Game constants mirrored from MidnightRun.sol. */
export const GAME = {
  maxTurns: 10,
  surfaceTurns: [3, 6, 9] as readonly number[],
  fugitiveTimeoutSec: 180,
  /** Suggested amount to move into a guest wallet: covers a few full rounds at Sepolia gas prices. */
  guestFundingEth: '0.02',
} as const

export const LINKS = {
  faucets: [
    { name: 'Google Cloud Web3 faucet', url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia' },
    { name: 'Alchemy faucet', url: 'https://www.alchemy.com/faucets/ethereum-sepolia' },
  ],
  zamaDocs: 'https://docs.zama.org/protocol',
  repo: null as string | null, // set once the (private) repo is published
} as const

export const explorerTx = (hash: string): string | null => (CHAIN.explorer ? `${CHAIN.explorer}/tx/${hash}` : null)
export const explorerAddress = (a: string): string | null => (CHAIN.explorer ? `${CHAIN.explorer}/address/${a}` : null)
