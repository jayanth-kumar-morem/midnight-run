// DEMO / UI-TEST backend: no chain, no FHE. A plaintext re-implementation of MidnightRun's rules running in the
// browser so the UI can be explored (and screenshotted) before the Sepolia deployment exists.
// Handles and tx hashes are random placeholders; "decryption" just reads the plaintext; no proof is verified.
import type { Address, Hex } from 'viem'
import { encodeAbiParameters } from 'viem'
import { isStepOrStay } from '../../../shared/grid'
import {
  beliefAfterTurn,
  beliefGreedyStrategy,
  botSample,
  mulberry32,
  spawnBelief,
  type Belief,
  type Rng,
} from '../../../shared/sim'
import type {
  DecryptResult,
  GameBackend,
  GameInfo,
  Pawns,
  ResolveResult,
  StepResult,
  TurnResult,
  TxRecord,
} from './types'

const START_PAWNS: Pawns = [1, 4, 6]
const SURFACE = [3, 6, 9]
const TIMEOUT = 180
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type DemoGame = {
  info: GameInfo
  pos: number
  caught: boolean
  posH: Hex
  caughtH: Hex
  trail: { cell: number; h: Hex }[]
  pawnHistory: number[][]
  surfaced: { turn: number; handle: Hex }[]
  belief: Belief // public belief, used only by the demo's bot Wardens in PvP
}

export class DemoBackend implements GameBackend {
  readonly kind = 'demo' as const
  readonly label = 'Demo mode · no chain, no FHE'
  readonly contract = null
  readonly account: Address = '0xDe00000000000000000000000000000000000001'
  private games = new Map<bigint, DemoGame>()
  private values = new Map<Hex, bigint | boolean>()
  private next = 1n
  private rng: Rng
  private delay: number

  constructor(seed = Date.now() & 0xffffffff, delayMs = 650) {
    this.rng = mulberry32(seed)
    this.delay = delayMs
  }

  private handle(v: bigint | boolean): Hex {
    let h = '0x'
    for (let i = 0; i < 32; i++) h += Math.floor(this.rng() * 256).toString(16).padStart(2, '0')
    this.values.set(h as Hex, v)
    return h as Hex
  }
  private async tx(label: string): Promise<TxRecord> {
    await sleep(this.delay)
    return { label, hash: this.handle(0n), url: null, at: Date.now() }
  }
  private g(id: bigint): DemoGame {
    const g = this.games.get(id)
    if (!g) throw new Error(`UnknownGame(${id})`)
    if (g.info.status !== 'active') throw new Error(`GameNotActive(${id})`)
    return g
  }

  private create(mode: 'solo' | 'pvp', wardens: Address, fugitive: Address): bigint {
    const id = this.next++
    const pos = 16 + Math.floor(this.rng() * 16)
    const posH = this.handle(1n << BigInt(pos))
    this.games.set(id, {
      info: {
        id,
        mode,
        status: 'active',
        phase: 'wardens',
        turn: 0,
        maxTurns: 10,
        wardens,
        fugitive,
        lastActionAt: Math.floor(Date.now() / 1000),
        pawns: [...START_PAWNS],
        trailLength: 1,
      },
      pos,
      caught: false,
      posH,
      caughtH: this.handle(false),
      trail: [{ cell: pos, h: posH }],
      pawnHistory: [],
      surfaced: [],
      belief: spawnBelief(),
    })
    return id
  }

  async startSolo() {
    const tx = await this.tx('startSolo')
    return { id: this.create('solo', this.account, '0x0000000000000000000000000000000000000000'), tx }
  }

  async createPvP(wardens: Address) {
    const tx = await this.tx('createPvP')
    const id = this.create('pvp', wardens, this.account)
    this.scheduleBotWardens(id)
    return { id, tx }
  }

  private commitStep(g: DemoGame, next: number): Hex | null {
    if (!g.caught) g.pos = next
    g.posH = this.handle(1n << BigInt(g.pos))
    g.trail.push({ cell: g.pos, h: g.posH })
    g.info.trailLength = g.trail.length
    if (g.info.mode === 'pvp') {
      g.info.phase = 'wardens'
      g.info.lastActionAt = Math.floor(Date.now() / 1000)
    }
    if (SURFACE.includes(g.info.turn)) {
      g.surfaced.push({ turn: g.info.turn, handle: g.posH })
      return g.posH
    }
    return null
  }

  async moveWardens(id: bigint, to: Pawns): Promise<TurnResult> {
    const g = this.g(id)
    if (g.info.phase !== 'wardens') throw new Error('WrongPhase')
    if (g.info.turn >= g.info.maxTurns) throw new Error('NoTurnsLeft')
    to.forEach((c, i) => {
      if (!isStepOrStay(g.info.pawns[i], c)) throw new Error(`IllegalPawnMove(${i}, ${g.info.pawns[i]}, ${c})`)
    })
    if (new Set(to).size !== 3) throw new Error('PawnsOverlap')
    const tx = await this.tx(`moveWardens [${to.join(',')}]`)
    g.info.pawns = [...to]
    g.info.turn++
    g.info.lastActionAt = Math.floor(Date.now() / 1000)
    g.pawnHistory.push([...to])
    g.caught = g.caught || to.includes(g.pos)
    g.caughtH = this.handle(g.caught)
    let surfacedHandle: Hex | null = null
    if (g.info.mode === 'solo') {
      surfacedHandle = this.commitStep(g, botSample(g.pos, to, this.rng))
    } else if (g.info.turn < g.info.maxTurns) {
      g.info.phase = 'fugitive'
    }
    return { tx, caughtHandle: g.caughtH, surfacedHandle }
  }

  async moveFugitive(id: bigint, dir: number): Promise<StepResult> {
    const g = this.g(id)
    if (g.info.mode !== 'pvp') throw new Error('NotPvP')
    if (g.info.phase !== 'fugitive') throw new Error('WrongPhase')
    const tx = await this.tx('moveFugitive (encrypted)')
    const r = Math.floor(g.pos / 8)
    const c = g.pos % 8
    const cand = [r > 0 ? g.pos - 8 : -1, c < 7 ? g.pos + 1 : -1, r < 3 ? g.pos + 8 : -1, c > 0 ? g.pos - 1 : -1]
    const target = dir >= 0 && dir < 4 ? cand[dir] : -1
    const next = target >= 0 && !g.info.pawns.includes(target) ? target : g.pos // illegal -> silent stay
    const surfacedHandle = this.commitStep(g, next)
    this.scheduleBotWardens(id)
    return { tx, surfacedHandle }
  }

  async timeoutStep(id: bigint): Promise<StepResult> {
    const g = this.g(id)
    if (g.info.mode !== 'pvp') throw new Error('NotPvP')
    if (g.info.phase !== 'fugitive') throw new Error('WrongPhase')
    if (Date.now() / 1000 < g.info.lastActionAt + TIMEOUT) throw new Error('TimeoutNotReached')
    const tx = await this.tx('timeoutStep')
    const surfacedHandle = this.commitStep(g, botSample(g.pos, g.info.pawns, this.rng))
    this.scheduleBotWardens(id)
    return { tx, surfacedHandle }
  }

  /** Demo PvP only: the Wardens are a bot playing from public information (caught bits + surfacings). */
  private scheduleBotWardens(id: bigint) {
    setTimeout(() => {
      const g = this.games.get(id)
      if (!g || g.info.status !== 'active' || g.info.phase !== 'wardens' || g.info.turn >= g.info.maxTurns) return
      if (g.caught) return
      const to = beliefGreedyStrategy([...g.info.pawns], g.belief, this.rng) as Pawns
      void this.moveWardens(id, to).then(() => {
        g.belief = beliefAfterTurn(g.belief, to)
        const s = g.surfaced.find((x) => x.turn === g.info.turn)
        if (s) g.belief = new Map([[g.pos, 1]])
      })
    }, 900)
  }

  async resolve(id: bigint, proof: DecryptResult): Promise<ResolveResult> {
    const g = this.g(id)
    const tx = await this.tx('resolve (demo: no proof check)')
    const caught = proof.clearValues[g.caughtH] === true
    if (!caught && g.info.turn < g.info.maxTurns) throw new Error('NotOver')
    g.info.status = caught ? 'caught' : 'escaped'
    return { tx, status: g.info.status, trailHandles: g.trail.map((t) => t.h) }
  }

  async getGame(id: bigint) {
    const g = this.games.get(id)
    if (!g) throw new Error(`UnknownGame(${id})`)
    return { ...g.info, pawns: [...g.info.pawns] as Pawns }
  }
  async posHandle(id: bigint) {
    return this.games.get(id)!.posH
  }
  async caughtHandle(id: bigint) {
    return this.games.get(id)!.caughtH
  }
  async trailHandles(id: bigint) {
    return this.games.get(id)!.trail.map((t) => t.h)
  }
  async pawnHistory(id: bigint) {
    return this.games.get(id)!.pawnHistory.map((p) => [...p])
  }
  async surfacings(id: bigint) {
    return [...this.games.get(id)!.surfaced]
  }

  async publicDecrypt(handles: Hex[]): Promise<DecryptResult> {
    await sleep(this.delay * 1.3)
    const clearValues: Record<string, bigint | boolean> = {}
    for (const h of handles) {
      const v = this.values.get(h)
      if (v === undefined) throw new Error('not publicly decryptable')
      clearValues[h] = v
    }
    const abiEncodedClearValues = encodeAbiParameters(
      handles.map((h) => ({ type: typeof clearValues[h] === 'boolean' ? 'bool' : 'uint32' })),
      handles.map((h) => clearValues[h]),
    )
    return { clearValues, abiEncodedClearValues, decryptionProof: '0x' }
  }

  async userDecrypt(handle: Hex) {
    await sleep(this.delay)
    return BigInt(this.values.get(handle) as bigint)
  }
}
