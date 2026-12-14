// Plays one PvP game end to end in TWO browser contexts (two wallets) and saves screenshots to docs/screens/.
//
//   node scripts/pvp.mjs [baseUrl] [--force-timeout] [--sepolia]
//
// Local (default): the app must be running with VITE_NETWORK=localhost against a local `npx hardhat node` (real contract, FHEVM
// mock coprocessor). Context A creates a guest wallet and plays Tinsel; context B creates another guest wallet
// and plays the Wardens. B shows its address in the PvP lobby, A creates the game for it, B joins by number.
// Tinsel steps toward a random free neighbour, and on turn 2 deliberately tries a blocked direction (it must
// become a silent stay). With --force-timeout, Tinsel skips its turn-1 move: the Wardens wait out the
// 180 s FUGITIVE_TIMEOUT and press "Force Tinsel's step" (contract timeoutStep).
// --sepolia: the app must be running with the default (Sepolia) config. Each context gets the TEST-ONLY bridge from
// scripts/test-signer.mjs: Tinsel signs as PLAYER1 and the Wardens as PLAYER2, both in this Node process; the keys
// never reach the pages. Real Sepolia ETH is spent. Screenshots get a "sepolia-" prefix.
// Uses the system Chrome (channel "chrome"); set CHROME_PATH to point at another binary.
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { installTestSigner } from './test-signer.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = process.env.SCREENS_OUT ?? resolve(here, '../../docs/screens')
const args = process.argv.slice(2)
const base = args.find((a) => !a.startsWith('--')) ?? 'http://localhost:5173/'
const forceTimeout = args.includes('--force-timeout')
const sepolia = args.includes('--sepolia')
const prefix = sepolia ? 'sepolia-' : ''
const ROLE = { tinsel: 'PLAYER1', wardens: 'PLAYER2' }
const TIMEOUT_TURN = 1
const BLOCKED_TURN = 2

mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const log = (...m) => console.log(`[pvp +${Math.round((Date.now() - t0) / 1000)}s]`, ...m)
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
)
const WATCHDOG_MS = Number(process.env.SCREENS_WATCHDOG_MS ?? (sepolia ? 3_600_000 : 1_200_000))
const LONG = sepolia ? 600_000 : 120_000
const pages = []
const watchdog = setTimeout(async () => {
  log(`watchdog: no finish after ${WATCHDOG_MS / 1000}s`)
  for (const [i, p] of pages.entries())
    await p.screenshot({ path: `/tmp/midnight-run-pvp-failure-${i}.png` }).catch(() => {})
  await browser.close().catch(() => {})
  process.exit(1)
}, WATCHDOG_MS)

async function openPlayer(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  pages.push(page)
  page.on('pageerror', (e) => log(`${name} pageerror:`, e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') log(`${name} console.error:`, m.text().slice(0, 300))
  })
  page.on('dialog', (d) => void d.accept())
  if (sepolia) await installTestSigner(page, ROLE[name], log)
  await page.goto(base)
  await page.getByRole('heading', { name: /Midnight Run/i }).first().waitFor()
  if (sepolia) {
    const panel = page.locator('section.panel.wallet')
    await panel.getByRole('button', { name: 'Connect wallet' }).click()
    await panel.getByText(/0x[0-9a-fA-F]{4}…/).first().waitFor({ timeout: 60_000 })
  } else {
    await page.getByRole('button', { name: 'Create guest' }).click()
    await page.getByRole('button', { name: 'Local faucet' }).click()
    await page.getByText(/[1-9]\d*\.\d{4} ETH/).first().waitFor({ timeout: 30_000 })
  }
  await page.getByRole('button', { name: /PvP/ }).and(page.locator(':enabled')).waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: /PvP/ }).and(page.locator(':enabled')).click()
  await page.locator('main.screen.lobby').waitFor()
  return page
}

const shot = async (page, name, opts = {}) => {
  const file = resolve(OUT, `${prefix}${name}.png`)
  await page.screenshot({ path: file, ...opts })
  log('saved', file)
}
const uiText = (page) =>
  page.evaluate(() => `${document.querySelector('.chip')?.textContent ?? ''} | ${document.querySelector('p.message')?.textContent ?? ''}`)

// Local only: every tx in the run must succeed (e.g. no second `resolve` racing the first one).
const { createPublicClient, http } = await import('viem')
const localRpc = createPublicClient({ transport: http(process.env.LOCAL_RPC_URL ?? 'http://127.0.0.1:8545') })
const startBlock = sepolia ? 0n : await localRpc.getBlockNumber()

let ok = false
try {
  const B = await openPlayer('wardens')
  const A = await openPlayer('tinsel')
  const wardensAddr = (await B.getByTestId('my-address').innerText()).trim()
  log('wardens address', wardensAddr)
  await shot(B, '10-pvp-lobby', { fullPage: true })

  await A.getByLabel(/Wardens player’s address/).fill(wardensAddr)
  await A.getByRole('button', { name: 'Create game' }).click()
  await A.getByText(/Only you can see this/).waitFor({ timeout: LONG })
  const id = Number((await A.locator('h1.game-title .muted').innerText()).replace('#', ''))
  log('created PvP game', id)

  await B.getByLabel(/Game number/).fill(String(id))
  await B.getByRole('button', { name: 'Join game' }).click()
  await B.locator('ol.turn-track').waitFor({ timeout: LONG })

  const timeline = []
  const shots = new Set()
  let lastA = ''
  let lastB = ''
  for (;;) {
    const endA = await A.locator('main.screen.end').count()
    const endB = await B.locator('main.screen.end').count()
    if (endA && endB) break
    for (const [p, who] of [
      [A, 'tinsel'],
      [B, 'wardens'],
    ]) {
      if (await p.locator('.chip-error').count()) throw new Error(`${who} error: ${await uiText(p)}`)
    }
    const ua = endA ? 'END' : await uiText(A)
    const ub = endB ? 'END' : await uiText(B)
    if (ua !== lastA) log(`[tinsel] ${(lastA = ua).slice(0, 150)}`)
    if (ub !== lastB) log(`[wardens] ${(lastB = ub).slice(0, 150)}`)

    // Wardens' turn?
    const wMove = B.locator('main.screen.game .controls .btn.primary')
    if (!endB && (await wMove.count()) && (await wMove.isEnabled())) {
      const turn = Number(/Turn (\d+)/.exec((await B.locator('ol.turn-track').getAttribute('aria-label')) ?? '')?.[1] ?? 0)
      await B.getByRole('button', { name: 'Ask the Lantern Keeper' }).click()
      await B.waitForTimeout(250)
      if (turn >= 2 && !shots.has('wardens')) {
        await shot(B, '12-pvp-wardens', { fullPage: true })
        shots.add('wardens')
      }
      log(`wardens: turn ${turn + 1}`)
      timeline.push(`W${turn + 1}`)
      await wMove.click()
      await B.waitForTimeout(500)
      continue
    }
    // Wardens: force Tinsel's step after the timeout.
    const force = B.getByRole('button', { name: "Force Tinsel's step" })
    if (!endB && (await force.count()) && (await force.isEnabled())) {
      if (!shots.has('timeout')) {
        await shot(B, '14-pvp-wardens-timeout', { fullPage: true })
        shots.add('timeout')
      }
      log('wardens: forcing Tinsel’s step (timeoutStep)')
      timeline.push('T-timeout')
      await force.click()
      await B.waitForTimeout(1000)
      continue
    }
    // Tinsel's turn?
    const live = A.locator('.pad button:enabled')
    if (!endA && (await live.count()) > 0 && /stepped onto you|survived the night/.test(ua))
      throw new Error('tinsel: the pad is live although the game is over')
    if (!endA && (await live.count()) === 5) {
      const turn = Number(/Turn (\d+)/.exec((await A.locator('ol.turn-track').getAttribute('aria-label')) ?? '')?.[1] ?? 0)
      if (forceTimeout && turn === TIMEOUT_TURN) {
        await A.waitForTimeout(1000) // stall on purpose; the Wardens will force the step
        continue
      }
      if (!shots.has('tinsel') && turn >= 2) {
        await shot(A, '11-pvp-tinsel', { fullPage: true })
        shots.add('tinsel')
      }
      const blocked = A.locator('.pad button.blocked')
      let label
      if (turn === BLOCKED_TURN && (await blocked.count())) {
        label = await blocked.first().innerText()
        log(`tinsel: turn ${turn}, trying blocked ${label} (must become a silent stay)`)
      } else {
        const free = await A.locator('.pad button:not(.blocked)').allInnerTexts()
        const moves = free.filter((l) => l !== 'Stay')
        label = moves.length ? moves[Math.floor(Math.random() * moves.length)] : 'Stay'
        log(`tinsel: turn ${turn}, moving ${label}`)
      }
      timeline.push(`T${turn}:${label}`)
      await A.locator('.pad button', { hasText: new RegExp(`^${label}$`) }).click()
      await A.waitForTimeout(800)
      continue
    }
    await A.waitForTimeout(500)
  }

  for (const [p, who] of [
    [A, 'tinsel'],
    [B, 'wardens'],
  ]) {
    await p.locator('ul.checks').waitFor({ timeout: LONG })
    await p.waitForTimeout(9_000)
    const head = (await p.locator('.end-head').innerText()).replace(/\s+/g, ' ')
    const checks = await p.locator('ul.checks li').evaluateAll((ls) => ls.map((l) => `${l.className}: ${l.textContent}`))
    log(`${who} end: ${head}`)
    for (const c of checks) log(`  ${c.slice(0, 160)}`)
    if (checks.some((c) => !c.startsWith('ok'))) throw new Error(`${who}: a replay check did not pass`)
    await shot(p, `13-pvp-end-${who}`, { fullPage: true })
  }
  log('timeline:', timeline.join(' '))
  if (!sepolia) {
    const head = await localRpc.getBlockNumber()
    let sent = 0
    let reverted = 0
    for (let b = startBlock + 1n; b <= head; b++) {
      for (const h of (await localRpc.getBlock({ blockNumber: b })).transactions) {
        sent++
        if ((await localRpc.getTransactionReceipt({ hash: h })).status !== 'success') reverted++
      }
    }
    log(`local chain: ${sent} txs in this run, ${reverted} reverted`)
    if (reverted) throw new Error(`${reverted} transaction(s) reverted`)
  }
  ok = true
} catch (e) {
  for (const [i, p] of pages.entries())
    await p.screenshot({ path: `/tmp/midnight-run-pvp-failure-${i}.png` }).catch(() => {})
  log('failure screenshots: /tmp/midnight-run-pvp-failure-*.png')
  throw e
} finally {
  clearTimeout(watchdog)
  await browser.close()
  if (ok) log('PvP game finished on both sides')
}
