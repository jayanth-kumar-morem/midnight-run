// Plaintext simulator of a solo Midnight Run game, used to tune Warden starts / surfacing / turns.
// The bot step mirrors MidnightRun._botStep exactly (candidate order N, E, S, W; random byte r;
// pass 1 = last safe candidate; pass 2 = last safe candidate k whose bit (r >> (k+2)) & 1 is set;
// pass 3 = candidate (r & 3) if safe), including its bias.

import { CELLS, dangerCells, neighbourCells, rowOf } from "./grid";

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Candidates in contract order N, E, S, W; null when off-grid. */
export function candidatesNESW(cell: number): (number | null)[] {
  const r = Math.floor(cell / 8);
  const c = cell % 8;
  return [
    r > 0 ? cell - 8 : null,
    c < 7 ? cell + 1 : null,
    r < 3 ? cell + 8 : null,
    c > 0 ? cell - 1 : null,
  ];
}

/** Exact distribution of the bot's next cell. */
export function botDistribution(
  cell: number,
  pawns: readonly number[],
): Map<number, number> {
  const danger = dangerCells(pawns);
  const cand = candidatesNESW(cell);
  const safe = cand.map((x) => x !== null && !danger.has(x));
  const out = new Map<number, number>();
  const add = (c: number, p: number) => out.set(c, (out.get(c) ?? 0) + p);
  for (let r = 0; r < 64; r++) add(stepWith(cell, cand, safe, r), 1 / 64); // only bits 0..5 of r matter
  return out;
}

function stepWith(
  cell: number,
  cand: (number | null)[],
  safe: boolean[],
  r: number,
): number {
  let chosen = cell;
  for (let k = 0; k < 4; k++) if (safe[k]) chosen = cand[k]!; // pass 1
  for (let k = 0; k < 4; k++)
    if (safe[k] && (r >> (k + 2)) & 1) chosen = cand[k]!; // pass 2
  const pick = r & 3;
  if (safe[pick]) chosen = cand[pick]!; // pass 3
  return chosen;
}

export function botSample(
  cell: number,
  pawns: readonly number[],
  rng: Rng,
): number {
  const danger = dangerCells(pawns);
  const cand = candidatesNESW(cell);
  const safe = cand.map((x) => x !== null && !danger.has(x));
  return stepWith(cell, cand, safe, Math.floor(rng() * 256));
}

export type Config = {
  startPawns: number[];
  surfaceTurns: number[];
  maxTurns: number;
};

export type Belief = Map<number, number>;

function normalize(b: Belief): Belief {
  let s = 0;
  for (const v of b.values()) s += v;
  const out = new Map<number, number>();
  if (s === 0) return out;
  for (const [k, v] of b) if (v > 0) out.set(k, v / s);
  return out;
}

function propagate(b: Belief, pawns: readonly number[]): Belief {
  const out = new Map<number, number>();
  for (const [c, p] of b)
    for (const [n, q] of botDistribution(c, pawns))
      out.set(n, (out.get(n) ?? 0) + p * q);
  return out;
}

function jointMoves(pawns: readonly number[]): number[][] {
  const opts = pawns.map((p) => [p, ...neighbourCells(p)]);
  const res: number[][] = [];
  for (const a of opts[0])
    for (const b of opts[1])
      for (const c of opts[2]) {
        if (a !== b && a !== c && b !== c) res.push([a, b, c]);
      }
  return res;
}

const manhattan = (a: number, b: number) =>
  Math.abs((a % 8) - (b % 8)) + Math.abs(Math.floor(a / 8) - Math.floor(b / 8));

export type Strategy = (pawns: number[], belief: Belief, rng: Rng) => number[];

/** Random legal moves (a careless player). */
export const randomStrategy: Strategy = (pawns, _b, rng) => {
  const m = jointMoves(pawns);
  return m[Math.floor(rng() * m.length)];
};

/** One-step lookahead on the public Bayesian belief: maximize immediate hit chance, then the chance Tinsel ends
 *  up stuck next to a Warden (caught next turn), then closeness. Uses only public information. */
export const beliefGreedyStrategy: Strategy = (pawns, belief) => {
  let best = pawns;
  let bestScore = -Infinity;
  for (const m of jointMoves(pawns)) {
    let hit = 0;
    const rest = new Map<number, number>();
    for (const [c, p] of belief) {
      if (m.includes(c)) hit += p;
      else rest.set(c, p);
    }
    const next = propagate(rest, m);
    const danger = dangerCells(m);
    let stuck = 0;
    let dist = 0;
    for (const [c, p] of next) {
      if (danger.has(c)) stuck += p; // only possible when it had no safe step: a Warden is adjacent
      dist += p * Math.min(...m.map((x) => manhattan(x, c)));
    }
    const score = hit * 100 + stuck * 60 - dist;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
};

/** Human-like: every Warden steps toward the single most likely cell (e.g. the last surfacing), ignoring the
 *  bot rule. */
export const chaseLikeliestStrategy: Strategy = (pawns, belief) => {
  let target = pawns[0];
  let bp = -1;
  for (const [c, p] of belief) if (p > bp) [target, bp] = [c, p];
  const next: number[] = [];
  for (let i = 0; i < 3; i++) {
    const opts = [pawns[i], ...neighbourCells(pawns[i])].filter(
      (c) => !next.includes(c) && !pawns.slice(i + 1).includes(c),
    );
    next.push(
      opts.reduce(
        (a, b) => (manhattan(b, target) < manhattan(a, target) ? b : a),
        opts[0],
      ),
    );
  }
  return next;
};

/** Public belief at game start: uniform over the 16 spawn cells (rows 2-3). */
export function spawnBelief(): Belief {
  const cells = Array.from({ length: CELLS }, (_, i) => i).filter(
    (i) => rowOf(i) >= 2,
  );
  return new Map(cells.map((c) => [c, 1 / cells.length]));
}

/** Belief update after a Wardens' turn whose public caught bit was false, followed by the bot's step. */
export function beliefAfterTurn(
  belief: Belief,
  pawns: readonly number[],
): Belief {
  const notCaught = normalize(
    new Map([...belief].filter(([c]) => !pawns.includes(c))),
  );
  return normalize(propagate(notCaught, pawns));
}

/**
 * PvP belief update: a human fugitive is not bound by the bot's flee rule. Any stay or orthogonal step that does not
 * land on a Warden is possible (an illegal choice becomes a stay), so spread the mass uniformly over those cells.
 * The support is exactly the set of cells Tinsel can reach; a timeout bot step is inside it too.
 */
export function beliefAfterTurnAnyMove(
  belief: Belief,
  pawns: readonly number[],
): Belief {
  const notCaught = normalize(
    new Map([...belief].filter(([c]) => !pawns.includes(c))),
  );
  const out = new Map<number, number>();
  for (const [c, p] of notCaught) {
    const options = [c, ...neighbourCells(c).filter((n) => !pawns.includes(n))];
    for (const n of options)
      out.set(n, (out.get(n) ?? 0) + p / options.length);
  }
  return normalize(out);
}

export type GameResult = { caught: boolean; turn: number };

/** `oracle`: the strategy is given the true position (point-mass belief) — an upper-bound sanity check. */
export function playSolo(
  cfg: Config,
  strategy: Strategy,
  rng: Rng,
  oracle = false,
): GameResult {
  let belief: Belief = spawnBelief();
  const spawnCells = [...belief.keys()];
  let pos = spawnCells[Math.floor(rng() * spawnCells.length)];
  let pawns = [...cfg.startPawns];
  for (let turn = 1; turn <= cfg.maxTurns; turn++) {
    pawns = strategy(pawns, oracle ? new Map([[pos, 1]]) : belief, rng);
    if (pawns.includes(pos)) return { caught: true, turn };
    pos = botSample(pos, pawns, rng);
    belief = beliefAfterTurn(belief, pawns); // public info: not caught, then one bot step
    if (cfg.surfaceTurns.includes(turn)) belief = new Map([[pos, 1]]);
  }
  return { caught: false, turn: cfg.maxTurns };
}

export function catchRate(
  cfg: Config,
  strategy: Strategy,
  games: number,
  seed = 1,
  oracle = false,
): { rate: number; meanTurn: number } {
  const rng = mulberry32(seed);
  let caught = 0;
  let turnSum = 0;
  for (let i = 0; i < games; i++) {
    const r = playSolo(cfg, strategy, rng, oracle);
    if (r.caught) {
      caught++;
      turnSum += r.turn;
    }
  }
  return { rate: caught / games, meanTurn: caught ? turnSum / caught : NaN };
}
