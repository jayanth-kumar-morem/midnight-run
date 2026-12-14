import { useCallback, useEffect, useRef, useState } from 'react'
import type { Hex } from 'viem'
import { isStepOrStay } from '../../../shared/grid'
import {
  beliefAfterTurn,
  beliefAfterTurnAnyMove,
  beliefGreedyStrategy,
  mulberry32,
  spawnBelief,
  type Belief,
} from '../../../shared/sim'
import { revertReason } from './chainBackend'
import { cellOf, type DecryptResult, type GameBackend, type GameInfo, type Pawns, type TxRecord } from './types'

export type Chip = 'idle' | 'tx' | 'decrypting' | 'waiting' | 'clear' | 'caught' | 'resolving' | 'error'

export type HandleRecord = {
  label: string
  handle: Hex
  acl: string
  turn: number
}

export type EndState = {
  status: 'caught' | 'escaped'
  resolveTx: TxRecord | null
  trailHandles: Hex[]
  verifiedOnchain: boolean
}

export type WardensGame = {
  info: GameInfo | null
  plan: Pawns | null
  selected: number | null
  chip: Chip
  message: string
  lastSeen: { cell: number; turn: number } | null
  flash: { cell: number; key: number } | null
  belief: Belief
  txs: TxRecord[]
  handles: HandleRecord[]
  end: EndState | null
  busy: boolean
  selectPawn: (i: number) => void
  clickCell: (cell: number) => void
  suggest: () => void
  resetPlan: () => void
  submit: () => Promise<void>
  /** PvP: once the fugitive has been idle for FUGITIVE_TIMEOUT, make Tinsel take the bot's random step. */
  forceStep: () => Promise<void>
}

/** Drives a Wardens game (solo, or the Wardens' side of PvP) from public information only. */
export function useWardensGame(backend: GameBackend, gameId: bigint, startTx?: TxRecord): WardensGame {
  const [info, setInfo] = useState<GameInfo | null>(null)
  const [plan, setPlan] = useState<Pawns | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [chip, setChip] = useState<Chip>('idle')
  const [message, setMessage] = useState('Move your Lantern Wardens: click a lantern, then a neighbouring street.')
  const [lastSeen, setLastSeen] = useState<{ cell: number; turn: number } | null>(null)
  const [flash, setFlash] = useState<{ cell: number; key: number } | null>(null)
  const [belief, setBelief] = useState<Belief>(spawnBelief())
  const [txs, setTxs] = useState<TxRecord[]>(() => (startTx ? [startTx] : []))
  const [handles, setHandles] = useState<HandleRecord[]>([])
  const [end, setEnd] = useState<EndState | null>(null)
  const [busy, setBusy] = useState(false)
  const rng = useRef(mulberry32(Number(gameId) * 104729 + 7))
  const seenSurface = useRef(new Set<number>())

  const refresh = useCallback(async () => {
    const g = await backend.getGame(gameId)
    setInfo(g)
    setPlan((p) => p ?? ([...g.pawns] as Pawns))
    return g
  }, [backend, gameId])

  useEffect(() => {
    let alive = true
    void (async () => {
      const g = await refresh()
      const pos = await backend.posHandle(gameId)
      if (!alive) return
      setHandles([{ label: 'spawn position (trail[0])', handle: pos, acl: posAclFor(g.mode === 'pvp'), turn: 0 }])
      if (g.status !== 'active') setMessage(`This game is already ${g.status}.`)
    })().catch((e) => setMessage(revertReason(e)))
    return () => {
      alive = false
    }
  }, [backend, gameId, refresh])

  const finish = useCallback(
    async (proof: DecryptResult, caught: boolean) => {
      setChip('resolving')
      setMessage(
        backend.kind === 'demo'
          ? caught
            ? 'Caught! Settling the result (demo: no proof)…'
            : 'Night is over. Settling the result (demo: no proof)…'
          : caught
            ? 'Caught! Proving it onchain…'
            : 'Night is over. Settling the result onchain…',
      )
      let r: Awaited<ReturnType<GameBackend['resolve']>> | undefined
      let current = proof
      for (let attempt = 1; !r; attempt++) {
        try {
          r = await backend.resolve(gameId, current)
        } catch (e) {
          // In PvP the fugitive's browser may have resolved first: pick up the settled game instead.
          const g = await backend.getGame(gameId)
          if (g.status !== 'active') {
            setEnd({
              status: g.status === 'caught' ? 'caught' : 'escaped',
              resolveTx: null,
              trailHandles: await backend.trailHandles(gameId),
              verifiedOnchain: backend.kind !== 'demo',
            })
            setChip(g.status === 'caught' ? 'caught' : 'clear')
            return
          }
          // A valid proof can still fail if the RPC node is a block behind (seen on Sepolia). Retry with a fresh one.
          if (attempt >= 3 || /NotOver/.test(revertReason(e))) throw e
          setMessage(`The network was a step behind. Retrying the proof (${attempt + 1}/3)…`)
          await new Promise((res) => setTimeout(res, 5000))
          current = await backend.publicDecrypt([await backend.caughtHandle(gameId)])
        }
      }
      setTxs((t) => [...t, r.tx])
      setHandles((h) => [
        ...h,
        ...r.trailHandles.map((handle, i) => ({
          label: `trail[${i}]`,
          handle,
          acl: 'made publicly decryptable by resolve',
          turn: i,
        })),
      ])
      setEnd({
        status: r.status === 'caught' ? 'caught' : 'escaped',
        resolveTx: r.tx,
        trailHandles: r.trailHandles,
        verifiedOnchain: backend.kind !== 'demo',
      })
      setChip(r.status === 'caught' ? 'caught' : 'clear')
    },
    [backend, gameId],
  )

  /** Decrypt the public caught bit; resolve if the game is over. Returns caught. */
  const checkNet = useCallback(
    async (g: GameInfo, caughtHandle: Hex) => {
      setChip('decrypting')
      setMessage('Net check: decrypting the public "caught" bit…')
      const proof = await backend.publicDecrypt([caughtHandle])
      const caught = proof.clearValues[caughtHandle] === true
      setChip(caught ? 'caught' : 'clear')
      if (caught || g.turn >= g.maxTurns) {
        await finish(proof, caught)
      }
      return caught
    },
    [backend, finish],
  )

  const showSurfacing = useCallback(
    async (turn: number, handle: Hex) => {
      if (seenSurface.current.has(turn)) return
      seenSurface.current.add(turn)
      setHandles((h) => [...h, { label: `surfaced position (turn ${turn})`, handle, acl: 'publicly decryptable', turn }])
      setMessage(`Turn ${turn}: Tinsel surfaces! Decrypting the sighting…`)
      const d = await backend.publicDecrypt([handle])
      const cell = cellOf(d.clearValues[handle])
      setLastSeen({ cell, turn })
      setFlash({ cell, key: Date.now() })
      setBelief(new Map([[cell, 1]]))
      setMessage(`Tinsel was spotted on turn ${turn}. It has slipped back into the dark.`)
    },
    [backend],
  )

  /** PvP (Wardens' side): Tinsel has stepped (or was forced to). Show the new public state. */
  const afterFugitiveStep = useCallback(
    async (g: GameInfo) => {
      setInfo(g)
      // A human Tinsel may step anywhere legal (next to a Warden too), not only where the solo bot would flee.
      setBelief((b) => beliefAfterTurnAnyMove(b, g.pawns))
      for (const s of await backend.surfacings(gameId)) await showSurfacing(s.turn, s.handle)
      setChip('idle')
      if (!seenSurface.current.has(g.turn)) setMessage('Tinsel moved. Your turn.')
    },
    [backend, gameId, showSurfacing],
  )

  // PvP (Wardens' side): wait for the fugitive, then pick up surfacings.
  useEffect(() => {
    if (!info || info.mode !== 'pvp' || info.status !== 'active' || info.phase !== 'fugitive' || end) return
    const kick = setTimeout(() => {
      setChip('waiting')
      setMessage('Waiting for Tinsel to move (encrypted)…')
    }, 0)
    const t = setInterval(() => {
      void (async () => {
        const g = await backend.getGame(gameId)
        if (g.phase === 'wardens' || g.status !== 'active') await afterFugitiveStep(g)
      })().catch(() => {})
    }, backend.kind === 'demo' ? 800 : 4000)
    return () => {
      clearTimeout(kick)
      clearInterval(t)
    }
  }, [info, backend, gameId, end, afterFugitiveStep])

  const selectPawn = (i: number) => setSelected((s) => (s === i ? null : i))

  const clickCell = (cell: number) => {
    if (!info || !plan || busy) return
    const atCell = plan.findIndex((p) => p === cell)
    if (selected === null) {
      if (atCell >= 0) setSelected(atCell)
      return
    }
    if (atCell >= 0 && atCell !== selected) {
      setSelected(atCell)
      return
    }
    if (!isStepOrStay(info.pawns[selected], cell)) {
      setMessage('A Warden walks one street at a time: pick a neighbouring cell (or its own cell to stay).')
      return
    }
    const next = [...plan] as Pawns
    next[selected] = cell
    setPlan(next)
    setSelected(null)
  }

  const suggest = () => {
    if (!info) return
    setPlan(beliefGreedyStrategy([...info.pawns], belief, rng.current) as Pawns)
    setSelected(null)
    setMessage('The Lantern Keeper suggests a sweep (from public clues only). Adjust it or send it.')
  }

  const resetPlan = () => {
    if (info) setPlan([...info.pawns] as Pawns)
    setSelected(null)
  }

  const submit = async () => {
    if (!info || !plan || busy || end) return
    setBusy(true)
    try {
      setChip('tx')
      setMessage('Sending the Wardens’ move…')
      const r = await backend.moveWardens(gameId, plan)
      setTxs((t) => [...t, r.tx])
      const g = await refresh()
      setPlan([...g.pawns] as Pawns)
      setHandles((h) => [
        ...h,
        { label: `caught bit (turn ${g.turn})`, handle: r.caughtHandle, acl: 'contract + publicly decryptable', turn: g.turn },
      ])
      const caught = await checkNet(g, r.caughtHandle)
      if (caught || g.turn >= g.maxTurns) return
      if (g.mode === 'solo') {
        setBelief((b) => beliefAfterTurn(b, g.pawns))
        if (r.surfacedHandle) await showSurfacing(g.turn, r.surfacedHandle)
        else setMessage(`Turn ${g.turn}: the net came up empty. Tinsel crept somewhere in the dark.`)
      }
    } catch (e) {
      setChip('error')
      setMessage(`Error: ${revertReason(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const forceStep = async () => {
    if (!info || busy || end) return
    setBusy(true)
    try {
      setChip('tx')
      setMessage('Tinsel ran out of time. Forcing the same flee-biased random step the solo bot takes…')
      const r = await backend.timeoutStep(gameId)
      setTxs((t) => [...t, r.tx])
      await afterFugitiveStep(await backend.getGame(gameId))
    } catch (e) {
      setChip('error')
      setMessage(`Error: ${revertReason(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return {
    info,
    plan,
    selected,
    chip,
    message,
    lastSeen,
    flash,
    belief,
    txs,
    handles,
    end,
    busy,
    selectPawn,
    clickCell,
    suggest,
    resetPlan,
    submit,
    forceStep,
  }
}

function posAclFor(isPvP: boolean): string {
  return isPvP
    ? 'contract + the fugitive only (FHE.allow); public only if surfaced'
    : 'contract only (FHE.allowThis); public only if surfaced'
}
