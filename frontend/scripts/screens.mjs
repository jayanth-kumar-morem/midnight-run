// Drives the running app with Playwright and saves screenshots to docs/screens/.
//
//   node scripts/screens.mjs [baseUrl] [--demo] [--need=caught,replay]
//
// --need limits the run to some of: title, midgame, surfacing, caught, replay (default: all).
// baseUrl defaults to http://localhost:5173/. Without --demo the app must be running with
// VITE_NETWORK=localhost against a local `npx hardhat node` (real contract, mock FHE coprocessor):
// the script creates a guest wallet in the page and funds it with the "Local faucet" button
// (hardhat_setBalance). With --demo it uses the in-memory demo backend (no chain, no FHE).
// Uses the system Chrome (channel "chrome"); set CHROME_PATH to point at another binary.
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = resolve(here, '../../docs/screens')
const args = process.argv.slice(2)
const demo = args.includes('--demo')
const base = args.find((a) => !a.startsWith('--')) ?? 'http://localhost:5173/'
const prefix = demo ? 'demo-' : ''
const ALL = ['title', 'midgame', 'surfacing', 'caught', 'replay']
const needArg = args.find((a) => a.startsWith('--need='))
const need = new Set(needArg ? needArg.slice(7).split(',') : ALL)
const MAX_GAMES = 6
const turnTimeout = demo ? 20_000 : 240_000

mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
)
const shot = async (page, name, opts = {}) => {
  const file = resolve(OUT, `${prefix}${name}.png`)
  await page.screenshot({ path: file, ...opts })
  console.log('saved', file)
}
const t0 = Date.now()
const log = (...m) => console.log(`[screens +${Math.round((Date.now() - t0) / 1000)}s]`, ...m)
// Rejects as soon as the game shows the red "Error" chip, with the message under the board.
const failOnError = (page) =>
  page
    .locator('.chip-error')
    .waitFor({ timeout: 0 })
    .then(async () => {
      throw new Error(`game error: ${await page.locator('p.message').innerText()}`)
    })

let failPage = null
// Watchdog: never hang silently. Save what the page shows, then exit non-zero.
const WATCHDOG_MS = Number(process.env.SCREENS_WATCHDOG_MS ?? (demo ? 180_000 : 900_000))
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
  const url = demo ? `${base}?demo=1&seed=7&fast=1` : base
  await page.goto(url)
  await page.getByRole('heading', { name: /Midnight Run/i }).first().waitFor()
  await page.waitForTimeout(800)
  if (need.has('title')) {
    await shot(page, '01-title', { fullPage: true })
    await page.locator('section.panel.how').screenshot({ path: resolve(OUT, `${prefix}02-how-it-works.png`) })
    log('saved how-it-works')
  }

  if (!demo) {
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
      // Either we can move again, or the game ended (caught banner / end screen).
      const moveBtn = page.locator('.controls .btn.primary')
      const state = await Promise.race([
        moveBtn.and(page.locator(':enabled')).waitFor({ timeout: turnTimeout }).then(() => 'move'),
        page.locator('.caught-banner').waitFor({ timeout: turnTimeout }).then(() => 'caught'),
        page.locator('main.screen.end').waitFor({ timeout: turnTimeout }).then(() => 'end'),
        failOnError(page),
      ])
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
      await page.getByRole('button', { name: 'Ask the Lantern Keeper' }).click()
      await page.waitForTimeout(250)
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
        const spotted = page.getByText(/spotted on turn 3/)
        const r = await Promise.race([
          spotted.waitFor({ timeout: turnTimeout }).then(() => 'spotted'),
          page.locator('.caught-banner').waitFor({ timeout: turnTimeout }).then(() => 'caught'),
          failOnError(page),
        ])
        if (r === 'spotted' && want.has('surfacing')) {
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
    if (want.has('replay') && caughtShot) {
      await shot(page, '07-replay', { fullPage: true })
      await page.getByRole('button', { name: 'Under the hood' }).click()
      await page.locator('aside.drawer').waitFor()
      await page.waitForTimeout(400)
      await shot(page, '08-under-the-hood')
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
