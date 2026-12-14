// Off-chain replay of a finished Midnight Run game from public data only:
//  - trail cells (publicly decrypted after `resolve`; trail[0] = spawn, trail[t] = position after turn t's step)
//  - Warden pawns per turn (from WardensMoved events)
//  - surfaced cells (publicly decrypted Surfaced handles)
//  - the resolved outcome
// Used by the contract tests, the Sepolia e2e script and the frontend end screen.

import { dangerCells, isStepOrStay, neighbourCells, rowOf } from "./grid";

export type ReplayInput = {
  mode: "solo" | "pvp";
  trail: number[];
  /** pawnsByTurn[t-1] = Warden cells after the Wardens' move of turn t (t = 1..turns) */
  pawnsByTurn: number[][];
  surfaced: { turn: number; cell: number }[];
  outcome: "caught" | "escaped";
  maxTurns: number;
};

export type ReplayCheck = { name: string; ok: boolean; detail: string };
export type ReplayResult = {
  ok: boolean;
  catchTurn: number | null;
  checks: ReplayCheck[];
};

export function replayGame(input: ReplayInput): ReplayResult {
  const { trail, pawnsByTurn, surfaced, outcome, mode } = input;
  const checks: ReplayCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) =>
    checks.push({ name, ok, detail });

  // First turn whose Wardens landed on Tinsel's position before that turn's step.
  let catchTurn: number | null = null;
  for (let t = 1; t <= pawnsByTurn.length && t - 1 < trail.length; t++) {
    if (pawnsByTurn[t - 1].includes(trail[t - 1])) {
      catchTurn = t;
      break;
    }
  }

  add(
    "spawn in rows 2-3",
    trail.length > 0 && [2, 3].includes(rowOf(trail[0])),
    `spawn cell ${trail[0]}`,
  );

  const badSteps: string[] = [];
  for (let i = 1; i < trail.length; i++) {
    if (!isStepOrStay(trail[i - 1], trail[i]))
      badSteps.push(`${trail[i - 1]}->${trail[i]} (turn ${i})`);
  }
  add(
    "every step is a stay or an orthogonal neighbour",
    badSteps.length === 0,
    badSteps.join(", ") || "all adjacent",
  );

  const ontoWarden: string[] = [];
  for (let t = 1; t < trail.length; t++) {
    if (catchTurn !== null && t >= catchTurn) break; // frozen on the capture cell afterwards
    if (pawnsByTurn[t - 1]?.includes(trail[t]))
      ontoWarden.push(`turn ${t} cell ${trail[t]}`);
  }
  add(
    "never steps onto a Warden",
    ontoWarden.length === 0,
    ontoWarden.join(", ") || "none",
  );

  const frozenBad: string[] = [];
  if (catchTurn !== null) {
    for (let t = catchTurn; t < trail.length; t++) {
      if (trail[t] !== trail[catchTurn - 1]) frozenBad.push(`turn ${t}`);
    }
  }
  add(
    "frozen after capture",
    frozenBad.length === 0,
    frozenBad.join(", ") || "ok",
  );

  const surfBad = surfaced
    .filter((s) => trail[s.turn] !== s.cell)
    .map((s) => `turn ${s.turn}: ${s.cell} vs ${trail[s.turn]}`);
  add(
    "surfaced cells match the trail",
    surfBad.length === 0,
    surfBad.join(", ") || `${surfaced.length} surfacing(s) match`,
  );

  const outcomeOk =
    outcome === "caught"
      ? catchTurn !== null
      : catchTurn === null && pawnsByTurn.length >= input.maxTurns;
  add(
    "outcome matches the first Warden landing",
    outcomeOk,
    catchTurn !== null
      ? `first landing on turn ${catchTurn}`
      : `no landing in ${pawnsByTurn.length} turns`,
  );

  if (mode === "solo") {
    // The solo bot only steps into cells outside the danger zone and stays only when no such cell exists.
    const ruleBad: string[] = [];
    for (let t = 1; t < trail.length; t++) {
      if (catchTurn !== null && t >= catchTurn) break;
      const danger = dangerCells(pawnsByTurn[t - 1]);
      const safe = neighbourCells(trail[t - 1]).filter((c) => !danger.has(c));
      const ok =
        safe.length > 0 ? safe.includes(trail[t]) : trail[t] === trail[t - 1];
      if (!ok) ruleBad.push(`turn ${t}`);
    }
    add(
      "solo flee rule (safe step if one exists, else stay)",
      ruleBad.length === 0,
      ruleBad.join(", ") || "ok",
    );
  }

  return { ok: checks.every((c) => c.ok), catchTurn, checks };
}
