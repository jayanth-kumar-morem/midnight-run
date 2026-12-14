/**
 * Plaintext catch-rate simulation for solo Midnight Run (no chain).
 * Usage: TS_NODE_TRANSPILE_ONLY=true npx ts-node scripts/simulate.ts [games]
 */
import { beliefGreedyStrategy, catchRate, chaseLikeliestStrategy, Config, randomStrategy } from "../../shared/sim";

const games = Number(process.argv[2] ?? 1000);
const variants: Array<[string, Config]> = [
  ["current: pawns [1,4,6], surface 3/6/9, 10 turns", { startPawns: [1, 4, 6], surfaceTurns: [3, 6, 9], maxTurns: 10 }],
  ["pawns [0,3,7]", { startPawns: [0, 3, 7], surfaceTurns: [3, 6, 9], maxTurns: 10 }],
  ["pawns [2,3,5]", { startPawns: [2, 3, 5], surfaceTurns: [3, 6, 9], maxTurns: 10 }],
  ["surface 2/4/6/8", { startPawns: [1, 4, 6], surfaceTurns: [2, 4, 6, 8], maxTurns: 10 }],
  ["surface 4/8 only", { startPawns: [1, 4, 6], surfaceTurns: [4, 8], maxTurns: 10 }],
  ["surface 3/6/9, 12 turns", { startPawns: [1, 4, 6], surfaceTurns: [3, 6, 9], maxTurns: 12 }],
  ["surface 3/6/9, 8 turns", { startPawns: [1, 4, 6], surfaceTurns: [3, 6], maxTurns: 8 }],
];
const pct = (r: { rate: number; meanTurn: number }) =>
  `${(r.rate * 100).toFixed(1)}%${Number.isNaN(r.meanTurn) ? "" : ` (t${r.meanTurn.toFixed(1)})`}`;
console.log(`games per cell: ${games}; (tX) = mean catch turn`);
console.log("| variant | random | chase-likeliest | belief-greedy | oracle-greedy |");
console.log("|---|---|---|---|---|");
for (const [name, cfg] of variants) {
  console.log(
    `| ${name} | ${pct(catchRate(cfg, randomStrategy, games, 11))} | ${pct(catchRate(cfg, chaseLikeliestStrategy, games, 11))} | ${pct(
      catchRate(cfg, beliefGreedyStrategy, games, 11),
    )} | ${pct(catchRate(cfg, beliefGreedyStrategy, Math.min(games, 500), 11, true))} |`,
  );
}
