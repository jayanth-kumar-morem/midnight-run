import { defineChain, type Chain } from 'viem'
import { hardhat, sepolia } from 'viem/chains'
import { CHAIN, NETWORK } from '../config'

/** The single chain this build talks to, with the configured RPC URL. */
export const appChain: Chain =
  NETWORK === 'localhost'
    ? defineChain({ ...hardhat, rpcUrls: { default: { http: [CHAIN.rpcUrl] } } })
    : defineChain({ ...sepolia, rpcUrls: { default: { http: [CHAIN.rpcUrl] } } })
