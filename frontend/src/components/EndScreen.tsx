import { useEffect, useState } from 'react'
import type { Hex } from 'viem'
import { replayGame, type ReplayResult } from '../../../shared/replay'
import { GAME } from '../config'
import { revertReason } from '../game/chainBackend'
import { cellOf, type GameBackend } from '../game/types'
import { Board } from './Board'
import { UnderTheHood } from './UnderTheHood'
import type { EndPayload } from './WardensScreen'

type Loaded = { trail: number[]; pawnsByTurn: number[][]; replay: ReplayResult; surfaced: { turn: number; cell: number }[] }

const START_PAWNS = [1, 4, 6]

export function EndScreen({ backend, gameId, payload, onAgain }: { backend: GameBackend; gameId: bigint; payload: EndPayload; onAgain: () => void }) {
  const { end, txs, handles, mode } = payload
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [drawer, setDrawer] = useState(false)

  useEffect(() => {
    let alive = true
    const load = async () => {
      const surf = await backend.surfacings(gameId)
      const all = [...new Set<Hex>([...end.trailHandles, ...surf.map((s) => s.handle)])]
      const [dec, pawnsByTurn] = await Promise.all([backend.publicDecrypt(all), backend.pawnHistory(gameId)])
      const trail = end.trailHandles.map((h) => cellOf(dec.clearValues[h]))
      const surfaced = surf.map((s) => ({ turn: s.turn, cell: cellOf(dec.clearValues[s.handle]) }))
      const replay = replayGame({ mode, trail, pawnsByTurn, surfaced, outcome: end.status, maxTurns: GAME.maxTurns })
      if (alive) setData({ trail, pawnsByTurn, replay, surfaced })
    }
    void (async () => {
      // Public RPCs and the relayer fail now and then: retry a few times before showing an error.
      for (let attempt = 1; alive; attempt++) {
        try {
          await load()
          if (alive) setError(null)
          return
        } catch (e) {
          if (attempt >= 4) throw e
          await new Promise((r) => setTimeout(r, 4000))
        }
      }
    })().catch((e) => alive && setError(revertReason(e)))
    return () => {
      alive = false
    }
  }, [backend, gameId, end, mode])

  useEffect(() => {
    if (!data || step >= data.trail.length - 1) return
    const t = setTimeout(() => setStep((s) => s + 1), 750)
    return () => clearTimeout(t)
  }, [data, step])

  const done = data !== null && step >= data.trail.length - 1
  const caught = end.status === 'caught'
  const pawnsNow = data ? (step === 0 ? START_PAWNS : data.pawnsByTurn[Math.min(step, data.pawnsByTurn.length) - 1]) : START_PAWNS

  return (
    <main className="screen end">
      <header className="end-head">
        <h1 className={caught ? 'win' : 'lose'}>{caught ? 'Tinsel is caught!' : 'Tinsel escaped into the night'}</h1>
        <p className="muted">
          {caught && data?.replay.catchTurn
            ? `The Lantern Wardens closed the net on turn ${data.replay.catchTurn}. The town star is safe.`
            : caught
              ? 'The Lantern Wardens closed the net. The town star is safe.'
              : 'Ten turns passed without a Warden landing on Tinsel.'}
        </p>
        {end.verifiedOnchain ? (
          <span className="badge ok">
            ✔ Verified onchain: <code>resolve()</code> checked the KMS proof of the “caught” bit
            {end.resolveTx ? '' : ' (sent by the other player)'}
            {backend.kind === 'localhost' ? ' (local FHEVM mock)' : ''}
          </span>
        ) : (
          <span className="badge warn">
            {backend.kind === 'demo'
              ? 'Demo mode: nothing was verified onchain'
              : 'Not verified: resolve() did not complete, so the result was not proven onchain'}
          </span>
        )}
      </header>

      <section className="replay">
        <h2>The escape route, revealed</h2>
        {error && <p className="error">Could not load the trail: {error}</p>}
        {!data && !error && <p className="muted">Decrypting the trail (every step is now public)…</p>}
        {data && (
          <>
            <div className="board-wrap">
              <Board
                ariaLabel="Replay of Tinsel's route"
                pawns={pawnsNow}
                path={data.trail.slice(0, step + 1)}
                tinsel={{ cell: data.trail[step], mood: done && caught ? 'caught' : 'replay' }}
                fog={false}
              />
            </div>
            <div className="replay-controls">
              <span className="muted">
                {step === 0 ? 'Spawn' : `After turn ${step}`} · cell {data.trail[step]}
              </span>
              <button type="button" className="btn ghost small" onClick={() => setStep(0)}>
                Replay
              </button>
            </div>
            <ul className="checks" aria-label="Replay checks">
              {data.replay.checks.map((c) => (
                <li key={c.name} className={done ? (c.ok ? 'ok' : 'bad') : 'pending'}>
                  <span className="tick" aria-hidden="true">
                    {done ? (c.ok ? '✔' : '✘') : '…'}
                  </span>
                  <span>
                    <b>{c.name}</b> <span className="muted small">{c.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="fineprint">
              These checks run in your browser on public data only: the decrypted trail, the Wardens’ moves from
              <code> WardensMoved</code> events, and the surfacings. They prove every step was legal. They cannot
              re-derive the FHE random numbers.
            </p>
          </>
        )}
      </section>

      <div className="controls">
        <button type="button" className="btn ghost" onClick={() => setDrawer(true)}>
          Under the hood
        </button>
        <button type="button" className="btn primary" onClick={onAgain}>
          Play again
        </button>
      </div>
      <UnderTheHood open={drawer} onClose={() => setDrawer(false)} contract={backend.contract} backendLabel={backend.label} handles={handles} txs={txs} />
    </main>
  )
}
