// Optional in-browser "guest" wallet: a fresh key generated in THIS browser and kept in localStorage, so a player
// can play without a wallet popup on every turn. The player funds it from their own wallet. No key of ours is
// ever shipped in the frontend. Anyone with access to this browser profile can use the key: testnet only.
import { createWalletClient, type Hex, type WalletClient } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { appChain, rpcTransport } from './chains'

const STORAGE_KEY = 'midnight-run.guest-wallet.v1'

export function loadGuestKey(): Hex | null {
  const v = localStorage.getItem(STORAGE_KEY)
  return v && /^0x[0-9a-fA-F]{64}$/.test(v) ? (v as Hex) : null
}

export function createGuestKey(): Hex {
  const k = generatePrivateKey()
  localStorage.setItem(STORAGE_KEY, k)
  return k
}

export function forgetGuestKey(): void {
  localStorage.removeItem(STORAGE_KEY)
}

export function guestWalletClient(key: Hex): WalletClient {
  return createWalletClient({ account: privateKeyToAccount(key), chain: appChain, transport: rpcTransport() })
}
