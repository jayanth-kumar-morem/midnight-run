import { defineChain, http, type Chain } from 'viem'
import { hardhat, sepolia } from 'viem/chains'
import { CHAIN, NETWORK } from '../config'

/** The single chain this build talks to, with the configured RPC URL. */
export const appChain: Chain =
  NETWORK === 'localhost'
    ? defineChain({ ...hardhat, rpcUrls: { default: { http: [CHAIN.rpcUrl] } } })
    : defineChain({ ...sepolia, rpcUrls: { default: { http: [CHAIN.rpcUrl] } } })

/**
 * HTTP transport for the app's RPC. viem's default (10 s, 3 retries) timed out once on the public Sepolia RPC
 * mid-game ("The request took too long to respond"), so allow 30 s per request and more retries.
 */
export function rpcTransport() {
  return http(CHAIN.rpcUrl, { timeout: 30_000, retryCount: 5, retryDelay: 500 })
}
