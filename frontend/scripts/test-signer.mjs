// Test-only EIP-1193 bridge for Playwright runs on Sepolia. The page gets a window.ethereum whose every request is
// forwarded to THIS Node process, which holds one test wallet's key (read from the private env file, never printed)
// and signs there. The key never enters the page, the bundle or the repo; the page only sees the address, tx hashes
// and signatures. Used by scripts/screens.mjs --sepolia (PLAYER1) and scripts/pvp.mjs --sepolia (PLAYER1 + PLAYER2).
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** @param {import('playwright-core').Page} page @param {string} role e.g. 'PLAYER1' @param {(...m: unknown[]) => void} log */
export async function installTestSigner(page, role, log) {
  const { createPublicClient, createWalletClient, http } = await import('viem')
  const { privateKeyToAccount } = await import('viem/accounts')
  const { sepolia: chain } = await import('viem/chains')
  const envPath = process.env.PRIVATE_ENV_PATH ?? resolve(here, '../../../private/.env')
  const line = readFileSync(envPath, 'utf8')
    .split('\n')
    .find((l) => l.trim().startsWith(`${role}_PRIVATE_KEY=`))
  if (!line) throw new Error(`${role}_PRIVATE_KEY not found in the private env file`)
  let key = line.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '')
  if (!key.startsWith('0x')) key = `0x${key}`
  const account = privateKeyToAccount(key)
  key = '' // drop our copy; viem's account keeps what it needs in this process
  const rpc = process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com'
  const pub = createPublicClient({ chain, transport: http(rpc) })
  const wallet = createWalletClient({ account, chain, transport: http(rpc) })
  const txLog = resolve('/tmp', 'midnight-run-sepolia-ui-txs.log')
  log(`test signer: ${role} ${account.address} (key stays in this Node process)`)

  const handle = async (method, params) => {
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [account.address]
      case 'eth_chainId':
        return `0x${chain.id.toString(16)}`
      case 'net_version':
        return String(chain.id)
      case 'wallet_switchEthereumChain':
      case 'wallet_addEthereumChain':
        return null
      case 'wallet_requestPermissions':
      case 'wallet_getPermissions':
        return [{ parentCapability: 'eth_accounts' }]
      case 'eth_sendTransaction': {
        const t = params[0]
        const hash = await wallet.sendTransaction({
          to: t.to,
          data: t.data,
          value: t.value ? BigInt(t.value) : 0n,
          gas: t.gas ? BigInt(t.gas) : undefined,
        })
        const sel = (t.data ?? '').slice(0, 10)
        log(`${role} tx sent ${hash} (selector ${sel})`)
        appendFileSync(txLog, `${new Date().toISOString()} ${role} ${hash} ${sel}\n`)
        return hash
      }
      case 'eth_signTypedData_v4': {
        const td = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1]
        const { EIP712Domain: _drop, ...types } = td.types
        return account.signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message })
      }
      case 'personal_sign':
        return account.signMessage({ message: { raw: params[0] } })
      default:
        return pub.request({ method, params })
    }
  }
  await page.exposeFunction('__midnightRunTestSigner', async (method, paramsJson) => {
    try {
      const result = await handle(method, JSON.parse(paramsJson))
      return JSON.stringify({ result }, (_k, v) => (typeof v === 'bigint' ? `0x${v.toString(16)}` : v))
    } catch (e) {
      return JSON.stringify({ error: { code: e?.code ?? -32603, message: String(e?.shortMessage ?? e?.message ?? e) } })
    }
  })
  await page.addInitScript(() => {
    const listeners = new Map()
    const provider = {
      isMetaMask: false,
      request: async ({ method, params }) => {
        const r = JSON.parse(await window.__midnightRunTestSigner(method, JSON.stringify(params ?? [])))
        if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code })
        return r.result
      },
      on: (ev, fn) => listeners.set(ev, [...(listeners.get(ev) ?? []), fn]),
      removeListener: (ev, fn) => listeners.set(ev, (listeners.get(ev) ?? []).filter((f) => f !== fn)),
    }
    window.ethereum = provider
  })
}
