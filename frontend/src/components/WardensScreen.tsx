import { useEffect, useState } from 'react'
import { GAME } from '../config'
import type { GameBackend } from '../game/types'
import { useWardensGame, type EndState, type HandleRecord } from '../game/useWardensGame'
import type { TxRecord } from '../game/types'
import { Board } from './Board'
import { StatusChip } from './StatusChip'
import { TurnTrack } from './TurnTrack'
import { UnderTheHood } from './UnderTheHood'

export type EndPayload = { end: EndState; txs: TxRecord[]; handles: HandleRecord[]; mode: 'solo' | 'pvp' }

type Props = {
  backend: GameBackend
  gameId: bigint
  /** The startSolo tx, so the Under-the-hood list starts with it. */
  startTx?: TxRecord
  onEnd: (p: EndPayload) => void
  onQuit: () => void
}

export function WardensScreen({ backend, gameId, startTx, onEnd, onQuit }: Props) {
  const g = useWardensGame(backend, gameId, startTx)
  const [tracks, setTracks] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const waitingOnFugitive = g.info?.mode === 'pvp' && g.info.status === 'active' && g.info.phase === 'fugitive' && !g.end

  // PvP: a clock for the fugitive's timeout, so the Wardens can force a step if Tinsel stalls.
  useEffect(() => {
    if (!waitingOnFugitive) return
    const t = setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => clearInterval(t)
  }, [waitingOnFugitive])

  useEffect(() => {
    if (!g.end || !g.info) return
    const t = setTimeout(() => onEnd({ end: g.end!, txs: g.txs, handles: g.handles, mode: g.info!.mode }), 1400)
    return () => clearTimeout(t)
  }, [g.end, g.info, g.txs, g.handles, onEnd])

  if (!g.info || !g.plan) {
    return (
      <main className="screen center">
        <p className="muted">Loading game #{gameId.toString()}…</p>
      </main>
    )
  }
  const { info } = g
  const changed = g.plan.some((c, i) => c !== info.pawns[i])
  const turnsAgo = g.lastSeen ? info.turn - g.lastSeen.turn : 0
  const canMove = !g.busy && !g.end && info.status === 'active' && info.phase === 'wardens' && info.turn < info.maxTurns
  const idleLeft = Math.max(0, Math.ceil(info.lastActionAt + GAME.fugitiveTimeoutSec - now))

  return (
    <main className="screen game">
      <header className="game-head">
        <div>
          <h1 className="game-title">
            {info.mode === 'solo' ? 'Solo hunt' : 'PvP · Wardens'} <span className="muted">#{gameId.toString()}</span>
          </h1>
          <TurnTrack turn={info.turn} />
        </div>
        <div className="head-right">
          <StatusChip chip={g.chip} />
          <button type="button" className="btn ghost small" onClick={() => setDrawer(true)}>
            Under the hood
          </button>
        </div>
      </header>

      <div className="board-wrap">
        <Board
          ariaLabel="Snowy town grid with three Lantern Wardens"
          pawns={g.plan}
          committed={info.pawns}
          selected={g.selected}
          onCell={canMove ? g.clickCell : undefined}
          heat={tracks ? g.belief : null}
          lastSeen={
            g.lastSeen
              ? { cell: g.lastSeen.cell, label: turnsAgo === 0 ? 'seen just now' : `last seen ${turnsAgo} turn${turnsAgo > 1 ? 's' : ''} ago` }
              : null
          }
          flash={g.flash}
        />
        {g.chip === 'caught' && <div className="caught-banner">CAUGHT!</div>}
      </div>

      <p className="message" aria-live="polite">
        {g.message}
      </p>

      <div className="controls">
        <button type="button" className="btn" onClick={g.suggest} disabled={!canMove}>
          Ask the Lantern Keeper
        </button>
        <button type="button" className="btn ghost" onClick={g.resetPlan} disabled={!canMove || !changed}>
          Reset
        </button>
        <button type="button" className="btn primary" onClick={() => void g.submit()} disabled={!canMove}>
          {changed ? 'Move Wardens' : 'Hold positions'}
        </button>
      </div>

      {waitingOnFugitive && (
        <p className="muted small timeout-note">
          {idleLeft > 0 ? (
            `If Tinsel does not move within ${Math.floor(idleLeft / 60)}:${String(idleLeft % 60).padStart(2, '0')}, anyone can force a random step.`
          ) : (
            <>
              Tinsel has stalled.{' '}
              <button type="button" className="btn small" onClick={() => void g.forceStep()} disabled={g.busy}>
                Force Tinsel's step
              </button>
            </>
          )}
        </p>
      )}

      <div className="toggles">
        <label>
          <input type="checkbox" checked={tracks} onChange={(e) => setTracks(e.target.checked)} /> Show footprints (where
          Tinsel could be, from public clues only)
        </label>
        <button type="button" className="btn link" onClick={onQuit}>
          Leave game
        </button>
      </div>

      <UnderTheHood
        open={drawer}
        onClose={() => setDrawer(false)}
        contract={backend.contract}
        backendLabel={backend.label}
        handles={g.handles}
        txs={g.txs}
      />
    </main>
  )
}
