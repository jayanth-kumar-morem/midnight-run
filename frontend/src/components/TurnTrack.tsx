import { GAME } from '../config'

export function TurnTrack({ turn, max = GAME.maxTurns }: { turn: number; max?: number }) {
  return (
    <ol className="turn-track" aria-label={`Turn ${turn} of ${max}`}>
      {Array.from({ length: max }, (_, i) => i + 1).map((t) => {
        const surf = GAME.surfaceTurns.includes(t)
        const state = t <= turn ? 'done' : t === turn + 1 ? 'next' : 'todo'
        return (
          <li key={t} className={`turn ${state}${surf ? ' surf' : ''}`} title={surf ? `Turn ${t}: Tinsel surfaces` : `Turn ${t}`}>
            <span>{t}</span>
            {surf && (
              <svg viewBox="0 0 16 10" aria-hidden="true">
                <path d="M1 5 Q8 -3 15 5 Q8 13 1 5Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="8" cy="5" r="2" fill="currentColor" />
              </svg>
            )}
          </li>
        )
      })}
    </ol>
  )
}
