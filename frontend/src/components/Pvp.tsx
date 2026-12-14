import { useCallback, useEffect, useRef, useState } from 'react'
import { isAddress, type Address, type Hex } from 'viem'
import { GAME } from '../config'
import { revertReason } from '../game/chainBackend'
import { cellOf, DIRS, type GameBackend, type GameInfo, type TxRecord } from '../game/types'
import type { HandleRecord } from '../game/useWardensGame'
import { Board } from './Board'
import { StatusChip } from './StatusChip'
import { TurnTrack } from './TurnTrack'
import { UnderTheHood } from './UnderTheHood'
import type { EndPayload } from './WardensScreen'

const DEMO_BOT_WARDENS: Address = '0xb0700000000000000000000000000000000000b0'

export function PvpLobby({
  backend,
  onFugitive,
  onWardens,
  onBack,
}: {
  backend: GameBackend
  onFugitive: (id: bigint) => void
  onWardens: (id: bigint) => void
  onBack: () => void
}) {
  const demo = backend.kind === 'demo'
  const [wardens, setWardens] = useState<string>(demo ? DEMO_BOT_WARDENS : '')
  const [joinId, setJoinId] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const create = async () => {
    setErr(null)
    if (!isAddress(wardens, { strict: false })) return setErr('Enter the Wardens player’s address (0x…).')
    setBusy(true)
    try {
      const { id } = await backend.createPvP(wardens)
      onFugitive(id)
    } catch (e) {
      setErr(revertReason(e))
    } finally {
      setBusy(false)
    }
  }

  const join = async () => {
    setErr(null)
    try {
      const id = BigInt(joinId)
      const g = await backend.getGame(id)
      if (g.mode !== 'pvp') return setErr('That is not a PvP game.')
      if (g.wardens.toLowerCase() !== backend.account.toLowerCase())
        return setErr(`Game #${id} is for Wardens ${g.wardens}, not your account.`)
      onWardens(id)
    } catch (e) {
      setErr(revertReason(e))
    }
  }

  return (
    <main className="screen lobby">
      <h1>PvP: two browsers, one secret</h1>
      <p className="muted">
        One player is Tinsel and steers with encrypted directions. Only Tinsel’s wallet may decrypt its position. The
        other player moves the Lantern Wardens and sees what everyone sees.
      </p>
      <div className="lobby-grid">
        <section className="panel">
          <h2>Play as Tinsel</h2>
          <label className="field">
            Wardens player’s address
            <input value={wardens} onChange={(e) => setWardens(e.target.value.trim())} placeholder="0x…" spellCheck={false} />
          </label>
          {demo && <p className="muted small">Demo mode: the Wardens are a bot that only uses public clues.</p>}
          <button type="button" className="btn primary" onClick={() => void create()} disabled={busy}>
            {busy ? 'Creating…' : 'Create game'}
          </button>
        </section>
        <section className="panel">
          <h2>Play as the Wardens</h2>
          <label className="field">
            Game number
            <input value={joinId} onChange={(e) => setJoinId(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="e.g. 7" />
          </label>
          <button type="button" className="btn" onClick={() => void join()} disabled={!joinId || demo}>
            Join game
          </button>
          {demo && <p className="muted small">Joining needs a second wallet on a real network.</p>}
        </section>
      </div>
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn link" onClick={onBack}>
        ← Back
      </button>
    </main>
  )
}

const PAD: { label: string; dir: number; area: string }[] = [
  { label: 'N', dir: DIRS.N, area: 'n' },
  { label: 'W', dir: DIRS.W, area: 'w' },
  { label: 'Stay', dir: DIRS.STAY, area: 'c' },
  { label: 'E', dir: DIRS.E, area: 'e' },
  { label: 'S', dir: DIRS.S, area: 's' },
]

function targetOf(cell: number, dir: number): number | null {
  const r = Math.floor(cell / 8)
  const c = cell % 8
  if (dir === DIRS.N) return r > 0 ? cell - 8 : null
  if (dir === DIRS.E) return c < 7 ? cell + 1 : null
  if (dir === DIRS.S) return r < 3 ? cell + 8 : null
  if (dir === DIRS.W) return c > 0 ? cell - 1 : null
  return cell
}

export function FugitiveScreen({
  backend,
  gameId,
  onEnd,
  onQuit,
}: {
  backend: GameBackend
  gameId: bigint
  onEnd: (p: EndPayload) => void
  onQuit: () => void
}) {
  const [info, setInfo] = useState<GameInfo | null>(null)
  const [pos, setPos] = useState<number | null>(null)
  const [posH, setPosH] = useState<Hex | null>(null)
  const [msg, setMsg] = useState('Waiting for the Wardens to make the first move…')
  const [busy, setBusy] = useState(false)
  const [txs, setTxs] = useState<TxRecord[]>([])
  const [handles, setHandles] = useState<HandleRecord[]>([])
  const [drawer, setDrawer] = useState(false)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const checkedTurn = useRef(0)
  const ended = useRef(false)

  const reveal = useCallback(
    async (h: Hex) => {
      setPosH(h)
      setHandles((x) => [...x, { label: 'your position', handle: h, acl: 'contract + YOU (FHE.allow), Wardens never', turn: 0 }])
      setPos(cellOf(await backend.userDecrypt(h)))
    },
    [backend],
  )

  const tick = useCallback(async () => {
    const g = await backend.getGame(gameId)
    setInfo(g)
    const h = await backend.posHandle(gameId)
    if (h !== posH) await reveal(h)
    if (ended.current) return
    // After each Wardens' turn, check the public caught bit; settle the game when it is over.
    const over = g.turn >= g.maxTurns && g.phase === 'wardens'
    if (g.status === 'active' && g.turn > checkedTurn.current && (g.phase === 'fugitive' || over)) {
      checkedTurn.current = g.turn
      const ch = await backend.caughtHandle(gameId)
      const proof = await backend.publicDecrypt([ch])
      const caught = proof.clearValues[ch] === true
      if (caught || over) {
        ended.current = true
        setMsg(caught ? 'A Warden stepped onto you. Settling onchain…' : 'You survived the night! Settling onchain…')
        try {
          const r = await backend.resolve(gameId, proof)
          setTxs((t) => [...t, r.tx])
          onEnd({
            end: { status: r.status === 'caught' ? 'caught' : 'escaped', resolveTx: r.tx, trailHandles: r.trailHandles, verifiedOnchain: backend.kind !== 'demo' },
            txs: [...txs, r.tx],
            handles,
            mode: 'pvp',
          })
        } catch {
          // The Wardens' browser may have resolved first.
          const g2 = await backend.getGame(gameId)
          if (g2.status !== 'active') {
            onEnd({
              end: { status: g2.status === 'caught' ? 'caught' : 'escaped', resolveTx: null, trailHandles: await backend.trailHandles(gameId), verifiedOnchain: backend.kind !== 'demo' },
              txs,
              handles,
              mode: 'pvp',
            })
          }
        }
        return
      }
      setMsg(`Turn ${g.turn}: the Wardens moved. The net missed you. Your move.`)
    }
  }, [backend, gameId, posH, reveal, onEnd, txs, handles])

  useEffect(() => {
    const first = setTimeout(() => void tick().catch((e) => setMsg(revertReason(e))), 0)
    const t = setInterval(() => {
      setNow(Date.now() / 1000)
      void tick().catch(() => {})
    }, backend.kind === 'demo' ? 900 : 4000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [tick, backend.kind])

  const move = async (dir: number) => {
    if (!info) return
    setBusy(true)
    try {
      setMsg('Encrypting your direction and sending it…')
      const r = await backend.moveFugitive(gameId, dir)
      setTxs((t) => [...t, r.tx])
      setMsg(r.surfacedHandle ? 'You surfaced this turn: everyone can now see where you are!' : 'Moved in secret. Nobody else can tell where, or whether you moved at all.')
      await tick()
    } catch (e) {
      setMsg(`Error: ${revertReason(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const yourTurn = info?.status === 'active' && info.phase === 'fugitive'
  const timeoutAt = info ? info.lastActionAt + GAME.fugitiveTimeoutSec : 0
  const left = Math.max(0, Math.floor(timeoutAt - now))

  return (
    <main className="screen game">
      <header className="game-head">
        <div>
          <h1 className="game-title">
            PvP · You are Tinsel <span className="muted">#{gameId.toString()}</span>
          </h1>
          <TurnTrack turn={info?.turn ?? 0} />
        </div>
        <div className="head-right">
          <StatusChip chip={busy ? 'tx' : yourTurn ? 'idle' : 'waiting'} label={!busy && !yourTurn ? 'Wardens are moving…' : undefined} />
          <button type="button" className="btn ghost small" onClick={() => setDrawer(true)}>
            Under the hood
          </button>
        </div>
      </header>
      <div className="board-wrap">
        <Board ariaLabel="Your private view of the town" pawns={info?.pawns ?? [1, 4, 6]} tinsel={pos !== null ? { cell: pos, mood: 'private' } : null} fog={false} />
        <div className="private-tag">
          {backend.kind === 'demo'
            ? 'Only you can see this · demo: plaintext in memory, no signature'
            : 'Only you can see this · decrypted with your EIP-712 signature'}
        </div>
      </div>
      <p className="message" aria-live="polite">
        {msg}
      </p>
      <div className="pad-row">
        <div className="pad" role="group" aria-label="Direction pad">
          {PAD.map((p) => {
            const t = pos !== null ? targetOf(pos, p.dir) : null
            const blocked = pos !== null && p.dir !== DIRS.STAY && (t === null || (info?.pawns ?? ([] as number[])).includes(t))
            return (
              <button
                key={p.label}
                type="button"
                className={`btn pad-${p.area}${blocked ? ' blocked' : ''}`}
                disabled={!yourTurn || busy}
                onClick={() => void move(p.dir)}
                title={blocked ? 'Blocked: this becomes a silent stay (nobody can tell)' : undefined}
              >
                {p.label}
              </button>
            )
          })}
        </div>
        <div className="pad-help muted small">
          {yourTurn ? (
            <>
              A blocked move silently becomes a stay. The transaction looks identical either way.
              <br />
              If you wait {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more, anyone can force a random step.
            </>
          ) : (
            'Waiting for the Wardens…'
          )}
        </div>
      </div>
      <button type="button" className="btn link" onClick={onQuit}>
        Leave game
      </button>
      <UnderTheHood open={drawer} onClose={() => setDrawer(false)} contract={backend.contract} backendLabel={backend.label} handles={handles} txs={txs} />
    </main>
  )
}
