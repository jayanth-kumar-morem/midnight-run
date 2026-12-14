import { dangerCells, neighbourCells } from '../../../shared/grid'

const CELL = 80
const PAD = 10
const W = 8 * CELL + PAD * 2
const H = 4 * CELL + PAD * 2

// Keep the ~110px-wide ghost label inside the board on the edge columns.
const labelX = (x: number) => Math.min(Math.max(x, 60), W - 60)
const cx = (cell: number) => PAD + (cell % 8) * CELL + CELL / 2
const cy = (cell: number) => PAD + Math.floor(cell / 8) * CELL + CELL / 2

export type BoardProps = {
  /** Pawn cells shown (the planned move, if any). */
  pawns: readonly number[]
  /** Pawn cells currently onchain; used for move targets and "from" ghosts. */
  committed?: readonly number[]
  selected?: number | null
  onCell?: (cell: number) => void
  heat?: Map<number, number> | null
  lastSeen?: { cell: number; label: string } | null
  flash?: { cell: number; key: number } | null
  tinsel?: { cell: number; mood: 'private' | 'caught' | 'replay' } | null
  path?: readonly number[]
  fog?: boolean
  ariaLabel: string
}

function House({ cell, lit }: { cell: number; lit: boolean }) {
  const x = PAD + (cell % 8) * CELL
  const y = PAD + Math.floor(cell / 8) * CELL
  const hue = [212, 222, 200, 230, 205][(cell * 7) % 5]
  const roof = (cell * 13) % 3
  return (
    <g className="house">
      <rect x={x + 2} y={y + 2} width={CELL - 4} height={CELL - 4} rx={10} className="street" />
      <rect x={x + 16} y={y + 34} width={CELL - 32} height={CELL - 44} rx={3} fill={`hsl(${hue} 30% ${lit ? 34 : 20}%)`} />
      {roof === 0 && <path d={`M${x + 12} ${y + 36} L${x + CELL / 2} ${y + 16} L${x + CELL - 12} ${y + 36} Z`} className="roof" />}
      {roof === 1 && <path d={`M${x + 12} ${y + 36} L${x + 22} ${y + 20} L${x + CELL - 22} ${y + 20} L${x + CELL - 12} ${y + 36} Z`} className="roof" />}
      {roof === 2 && <path d={`M${x + 12} ${y + 36} Q${x + CELL / 2} ${y + 10} ${x + CELL - 12} ${y + 36} Z`} className="roof" />}
      <rect x={x + 26} y={y + 44} width={9} height={9} rx={1.5} className={lit ? 'window lit' : 'window'} />
      <rect x={x + CELL - 35} y={y + 44} width={9} height={9} rx={1.5} className={lit ? 'window lit' : 'window'} />
    </g>
  )
}

function Lantern({ cell, n, selected, ghost }: { cell: number; n: number; selected?: boolean; ghost?: boolean }) {
  const x = cx(cell)
  const y = cy(cell)
  return (
    <g className={`lantern${selected ? ' selected' : ''}${ghost ? ' ghost' : ''}`} transform={`translate(${x} ${y})`}>
      {!ghost && <circle r={34} fill="url(#lanternGlow)" />}
      <circle r={20} className="lantern-disc" />
      <path d="M-6 -11 h12 l3 5 v12 l-3 5 h-12 l-3 -5 v-12 z" className="lantern-body" />
      <rect x={-3} y={-6} width={6} height={10} rx={2} className="lantern-flame" />
      <text y={33} textAnchor="middle" className="lantern-label">
        {n + 1}
      </text>
    </g>
  )
}

export function Tinsel({ x, y, scale = 1, mood }: { x: number; y: number; scale?: number; mood?: string }) {
  return (
    <g className={`tinsel ${mood ?? ''}`} transform={`translate(${x} ${y}) scale(${scale})`}>
      <circle r={17} className="tinsel-fluff" />
      <circle r={14} className="tinsel-body" />
      <circle cx={-5} cy={-2} r={3.4} fill="#fff" />
      <circle cx={5} cy={-2} r={3.4} fill="#fff" />
      <circle cx={-4.4} cy={-1.4} r={1.5} fill="#111" />
      <circle cx={5.6} cy={-1.4} r={1.5} fill="#111" />
      <path d="M14 -16 l2.2 4.6 5 .7 -3.6 3.5 .9 5 -4.5 -2.4 -4.5 2.4 .9 -5 -3.6 -3.5 5 -.7z" className="tinsel-star" />
    </g>
  )
}

export function Board(props: BoardProps) {
  const { pawns, committed = pawns, selected = null, onCell, heat, lastSeen, flash, tinsel, path, fog = true } = props
  const lit = dangerCells(pawns)
  const targets = selected !== null ? new Set([committed[selected], ...neighbourCells(committed[selected])]) : null
  const maxHeat = heat ? Math.max(...heat.values(), 1e-9) : 1
  const cells = Array.from({ length: 32 }, (_, i) => i)

  return (
    <svg className="board" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={props.ariaLabel}>
      <defs>
        <radialGradient id="lanternGlow">
          <stop offset="0%" stopColor="#ffd27a" stopOpacity="0.75" />
          <stop offset="100%" stopColor="#ffd27a" stopOpacity="0" />
        </radialGradient>
        <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      <rect x={0} y={0} width={W} height={H} rx={16} className="board-bg" />
      {cells.map((c) => (
        <House key={c} cell={c} lit={lit.has(c)} />
      ))}
      {fog &&
        cells
          .filter((c) => !lit.has(c))
          .map((c) => (
            <rect
              key={`fog${c}`}
              x={PAD + (c % 8) * CELL + 2}
              y={PAD + Math.floor(c / 8) * CELL + 2}
              width={CELL - 4}
              height={CELL - 4}
              rx={10}
              className="fog"
            />
          ))}
      {heat &&
        [...heat].map(([c, p]) => (
          <g key={`h${c}`} opacity={Math.min(1, 0.15 + (0.85 * p) / maxHeat)} className="tracks">
            <ellipse cx={cx(c) - 7} cy={cy(c) + 6} rx={4} ry={6} />
            <ellipse cx={cx(c) + 7} cy={cy(c) - 4} rx={4} ry={6} />
          </g>
        ))}
      {path && path.length > 1 && (
        <polyline className="trail-path" points={path.map((c) => `${cx(c)},${cy(c)}`).join(' ')} />
      )}
      {path?.map((c, i) => (
        <circle key={`p${i}`} cx={cx(c)} cy={cy(c)} r={i === 0 ? 7 : 4.5} className={i === 0 ? 'trail-spawn' : 'trail-dot'} />
      ))}
      {targets &&
        [...targets].map((c) => (
          <rect
            key={`t${c}`}
            x={PAD + (c % 8) * CELL + 6}
            y={PAD + Math.floor(c / 8) * CELL + 6}
            width={CELL - 12}
            height={CELL - 12}
            rx={8}
            className="target"
          />
        ))}
      {lastSeen && (
        <g className="ghost-seen">
          <Tinsel x={cx(lastSeen.cell)} y={cy(lastSeen.cell)} mood="ghost" />
          <text x={labelX(cx(lastSeen.cell))} y={cy(lastSeen.cell) - 29} textAnchor="middle" className="ghost-label">
            {lastSeen.label}
          </text>
        </g>
      )}
      {flash && (
        <g key={flash.key} className="flash">
          <circle cx={cx(flash.cell)} cy={cy(flash.cell)} r={20} className="flash-ring" />
          <circle cx={cx(flash.cell)} cy={cy(flash.cell)} r={20} className="flash-ring delay" />
        </g>
      )}
      {committed.map((c, i) =>
        c !== pawns[i] ? <Lantern key={`g${i}`} cell={c} n={i} ghost /> : null,
      )}
      {pawns.map((c, i) => (
        <Lantern key={`l${i}`} cell={c} n={i} selected={selected === i} />
      ))}
      {tinsel && <Tinsel x={cx(tinsel.cell)} y={cy(tinsel.cell)} mood={tinsel.mood} />}
      {onCell &&
        cells.map((c) => (
          <rect
            key={`hit${c}`}
            data-cell={c}
            x={PAD + (c % 8) * CELL}
            y={PAD + Math.floor(c / 8) * CELL}
            width={CELL}
            height={CELL}
            className="hit"
            role="button"
            tabIndex={0}
            aria-label={`row ${Math.floor(c / 8) + 1}, column ${(c % 8) + 1}${pawns.includes(c) ? `, Warden ${pawns.indexOf(c) + 1}` : ''}`}
            onClick={() => onCell(c)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onCell(c)
              }
            }}
          />
        ))}
    </svg>
  )
}
