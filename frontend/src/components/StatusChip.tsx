import type { Chip } from '../game/useWardensGame'

const LABEL: Record<Chip, string> = {
  idle: 'Your move',
  tx: 'Tx pending…',
  decrypting: 'Net check: decrypting…',
  waiting: 'Tinsel is moving…',
  clear: 'Net check: clear',
  caught: 'CAUGHT',
  resolving: 'Proving onchain…',
  error: 'Error',
}

export function StatusChip({ chip, label }: { chip: Chip; label?: string }) {
  const spin = chip === 'tx' || chip === 'decrypting' || chip === 'resolving' || chip === 'waiting'
  return (
    <span className={`chip chip-${chip}`} role="status" aria-live="polite">
      {spin && <span className="spinner" aria-hidden="true" />}
      {label ?? LABEL[chip]}
    </span>
  )
}
