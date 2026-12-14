// Drives the running app with Playwright and saves screenshots to docs/screens/.
//
//   node scripts/screens.mjs [baseUrl] [--demo | --sepolia] [--need=caught,replay]
//
// --need limits the run to some of: title, midgame, surfacing, caught, replay (default: all).
// baseUrl defaults to http://localhost:5173/. Without --demo the app must be running with
// VITE_NETWORK=localhost against a local `npx hardhat node` (real contract, mock FHE coprocessor):
// the script creates a guest wallet in the page and funds it with the "Local faucet" button
// (hardhat_setBalance). With --demo it uses the in-memory demo backend (no chain, no FHE).
// With --sepolia the app must be running with the default (Sepolia) config. The script installs a TEST-ONLY
// window.ethereum in the page that forwards every request to THIS Node process, which holds PLAYER1's key
// (read from ../private/.env, or PRIVATE_ENV_PATH) and signs there. The key never enters the page, the bundle or
// the repo; the page only ever sees the address, tx hashes and signatures. Real Sepolia ETH is spent.
// Uses the system Chrome (channel "chrome"); set CHROME_PATH to point at another binary.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = process.env.SCREENS_OUT ?? resolve(here, '../../docs/screens')
const args = process.argv.slice(2)
const demo = args.includes('--demo')
const sepolia = args.includes('--sepolia')
const base = args.find((a) => !a.startsWith('--')) ?? 'http://localhost:5173/'
const prefix = demo ? 'demo-' : sepolia ? 'sepolia-' : ''
const ALL = ['title', 'midgame', 'surfacing', 'caught', 'replay']
const needArg = args.find((a) => a.startsWith('--need='))
const need = new Set(needArg ? needArg.slice(7).split(',') : ALL)
const MAX_GAMES = Number(process.env.SCREENS_MAX_GAMES ?? (sepolia ? 2 : 6))
const turnTimeout = demo ? 20_000 : sepolia ? 900_000 : 240_000

mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
)
const shot = async (page, name, opts = {}) => {
  const file = resolve(OUT, `${prefix}${name}.png`)
  await page.screenshot({ path: file, ...opts })
  console.log('saved', file)
}
// Polls the DOM for the game state, ending states first. Throws on the red Error chip or after `timeout` ms.
let lastSeenUi = ''
async function pollState(page, timeout, extra = null) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    const { st, ui } = await page.evaluate((extraText) => {
      const chip = document.querySelector('.chip')?.textContent ?? ''
      const msg = document.querySelector('p.message')?.textContent ?? ''
      const ui = `${chip} | ${msg}`
      if (document.querySelector('.chip-error')) return { st: 'error', ui }
      if (document.querySelector('main.screen.end')) return { st: 'end', ui }
      if (document.querySelector('.caught-banner')) return { st: 'caught', ui }
      if (extraText && msg.includes(extraText)) return { st: 'extra', ui }
      const b = document.querySelector('main.screen.game .controls .btn.primary')
      return { st: b && !b.disabled ? 'move' : 'wait', ui }
    }, extra)
    if (ui !== lastSeenUi) {
      lastSeenUi = ui
      console.log(`[ui] ${ui.slice(0, 140)}`)
    }
    if (st === 'error') throw new Error(`game error: ${ui}`)
    if (st !== 'wait' && !(extra && st === 'move')) return st
    await page.waitForTimeout(400)
  }
  throw new Error(`no game progress within ${timeout / 1000}s`)
}
const t0 = Date.now()
const log = (...m) => console.log(`[screens +${Math.round((Date.now() - t0) / 1000)}s]`, ...m)

let failPage = null
// Watchdog: never hang silently. Save what the page shows, then exit non-zero.
const WATCHDOG_MS = Number(process.env.SCREENS_WATCHDOG_MS ?? (demo ? 180_000 : sepolia ? 3_600_000 : 900_000))
const watchdog = setTimeout(async () => {
  log(`watchdog: no finish after ${WATCHDOG_MS / 1000}s`)
  if (failPage) await failPage.screenshot({ path: '/tmp/midnight-run-screens-failure.png' }).catch(() => {})
  await browser.close().catch(() => {})
  process.exit(1)
}, WATCHDOG_MS)
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => log('pageerror:', e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log(`console.${m.type()}:`, m.text().slice(0, 300))
  })
  failPage = page
  page.on('dialog', (d) => void d.accept())
  if (sepolia) await installTestSigner(page)
  const url = demo ? `${base}?demo=1&seed=7&fast=1` : base
  await page.goto(url)
  await page.getByRole('heading', { name: /Midnight Run/i }).first().waitFor()
  await page.waitForTimeout(800)
  if (need.has('title')) {
    await shot(page, '01-title', { fullPage: true })
    await page.locator('section.panel.how').screenshot({ path: resolve(OUT, `${prefix}02-how-it-works.png`) })
    log('saved how-it-works')
  }

  if (sepolia) {
    const panel = page.locator('section.panel.wallet')
    await panel.getByRole('button', { name: 'Connect wallet' }).click()
    await panel.getByText(/0x[0-9a-fA-F]{4}…/).first().waitFor({ timeout: 60_000 })
    await page.getByRole('button', { name: /Play solo/ }).and(page.locator(':enabled')).waitFor({ timeout: 60_000 })
    if (need.has('title'))
      await shot(page, '03-wallet-injected', { clip: await panel.boundingBox() })
  } else if (!demo) {
    await page.getByRole('button', { name: 'Create guest' }).click()
    await page.getByRole('button', { name: 'Local faucet' }).click()
    await page.getByText(/[1-9]\d*\.\d{4} ETH/).first().waitFor({ timeout: 30_000 })
    if (need.has('title'))
      await shot(page, '03-wallet-guest', { clip: await page.locator('section.panel.wallet').boundingBox() })
  }

  const want = new Set(['midgame', 'surfacing', 'caught', 'replay'].filter((w) => need.has(w)))
  for (let game = 1; game <= MAX_GAMES && want.size > 0; game++) {
    log(`game ${game}, still need: ${[...want].join(', ')}`)
    await page.getByRole('button', { name: /Play solo/ }).click()
    await page.locator('ol.turn-track').waitFor({ timeout: 120_000 })

    let caughtShot = false
    for (;;) {
      // Either we can move again, or the game ended (caught banner / end screen). The move button is scoped to
      // the game screen: the end screen's "Play again" is also a `.controls .btn.primary`.
      const moveBtn = page.locator('main.screen.game .controls .btn.primary')
      const state = await pollState(page, turnTimeout)
      if (state === 'caught' && !caughtShot) {
        caughtShot = true
        if (want.has('caught')) {
          await page.waitForTimeout(500) // let the banner finish fading in
          await shot(page, '06-caught')
          want.delete('caught')
        }
        await page.locator('main.screen.end').waitFor({ timeout: 60_000 })
        break
      }
      if (state === 'end') break
      const label = await page
        .locator('ol.turn-track')
        .getAttribute('aria-label', { timeout: 3000 })
        .catch(() => null)
      if (label === null) continue // the screen changed under us (game just ended)
      const turn = Number(/Turn (\d+)/.exec(label)?.[1] ?? 0)
      log(`game ${game}: playing turn ${turn + 1}`)
      // SCREENS_STRATEGY=hold (test only): never move, so Tinsel escapes; exercises the escape -> end-screen path.
      if (process.env.SCREENS_STRATEGY !== 'hold') {
        await page.getByRole('button', { name: 'Ask the Lantern Keeper' }).click()
        await page.waitForTimeout(250)
      }
      if (turn === 4 && want.has('midgame')) {
        await shot(page, '04-board-midgame')
        want.delete('midgame')
        // Also a phone-sized view of the same board.
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(300)
        await shot(page, '04b-board-mobile', { fullPage: true })
        await page.setViewportSize({ width: 1280, height: 860 })
        await page.waitForTimeout(300)
      }
      await moveBtn.click()
      if (turn === 2) {
        // Turn 3 is a surfacing turn: catch the flash.
        const r = await pollState(page, turnTimeout, 'spotted on turn 3')
        if (r === 'extra' && want.has('surfacing')) {
          await page.waitForTimeout(350)
          await shot(page, '05-surfacing')
          want.delete('surfacing')
        }
      }
    }

    // End screen: wait for the replay checks and for the animation to finish.
    await page.locator('ul.checks').waitFor({ timeout: 300_000 })
    const outcome = (await page.locator('.end-head').innerText()).split('\n')[0]
    log('end screen:', outcome)
    await page.waitForTimeout(9_000)
    // Prefer a caught game's replay; on Sepolia (real gas, minutes per game) take the first end screen.
    if (want.has('replay') && (caughtShot || sepolia)) {
      await shot(page, '07-replay', { fullPage: true })
      await page.getByRole('button', { name: 'Under the hood' }).click()
      await page.locator('aside.drawer').waitFor()
      await page.waitForTimeout(400)
      await shot(page, '08-under-the-hood')
      // The same drawer scrolled to its transaction list (Etherscan links on Sepolia).
      await page.locator('ul.tx-list').scrollIntoViewIfNeeded()
      await page.waitForTimeout(300)
      await shot(page, '08b-under-the-hood-txs')
      await page.getByRole('button', { name: 'Close' }).click()
      want.delete('replay')
    }
    if (want.size > 0) {
      await page.getByRole('button', { name: 'Play again' }).click()
      await page.getByRole('heading', { name: /Midnight Run/i }).first().waitFor()
    }
  }
  if (want.size > 0) log('MISSING screens:', [...want].join(', '))

  if (demo) {
    // PvP fugitive view (demo backend: the Wardens are a bot).
    await page.goto(`${base}?demo=1&seed=11&fast=1`)
    await page.getByRole('button', { name: /PvP/ }).click()
    await page.getByRole('button', { name: /Create game/ }).click()
    await page.getByText(/Only you can see this/).waitFor({ timeout: 30_000 })
    await page.locator('.chip-idle').waitFor({ timeout: 30_000 }) // Tinsel's turn: the pad is live
    await page.waitForTimeout(500)
    await shot(page, '09-pvp-fugitive', { fullPage: true })
  }
  await ctx.close()
} catch (e) {
  if (failPage) {
    await failPage.screenshot({ path: '/tmp/midnight-run-screens-failure.png' }).catch(() => {})
    log('failure screenshot: /tmp/midnight-run-screens-failure.png')
  }
  throw e
} finally {
  clearTimeout(watchdog)
  await browser.close()
}

// ---------------------------------------------------------------------------------------------------------------
// Test-only EIP-1193 bridge for --sepolia. Signing happens here in Node; the page gets results only.
async function installTestSigner(page) {
  const { createPublicClient, createWalletClient, http } = await import('viem')
  const { privateKeyToAccount } = await import('viem/accounts')
  const { sepolia: chain } = await import('viem/chains')
  const envPath = process.env.PRIVATE_ENV_PATH ?? resolve(here, '../../../private/.env')
  const line = readFileSync(envPath, 'utf8')
    .split('\n')
    .find((l) => l.trim().startsWith('PLAYER1_PRIVATE_KEY='))
  if (!line) throw new Error('PLAYER1_PRIVATE_KEY not found in the private env file')
  let key = line.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '')
  if (!key.startsWith('0x')) key = `0x${key}`
  const account = privateKeyToAccount(key)
  key = '' // drop our copy; viem's account keeps what it needs in this process
  const rpc = process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com'
  const pub = createPublicClient({ chain, transport: http(rpc) })
  const wallet = createWalletClient({ account, chain, transport: http(rpc) })
  const txLog = resolve('/tmp', 'midnight-run-sepolia-ui-txs.log')
  log(`test signer: PLAYER1 ${account.address} (key stays in this Node process)`)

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
        log(`tx sent ${hash} (selector ${sel})`)
        appendFileSync(txLog, `${new Date().toISOString()} ${hash} ${sel}\n`)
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
