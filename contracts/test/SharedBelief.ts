import { expect } from "chai";

import { beliefAfterTurn, beliefAfterTurnAnyMove, type Belief, spawnBelief } from "../../shared/sim";

// Real data from Sepolia PvP game 14 (docs/sepolia-run.md): the decrypted trail and the Wardens' cells per turn.
const TRAIL = [24, 25, 25, 24, 16, 24, 16, 24, 25, 24];
const PAWNS = [
  [9, 12, 14],
  [17, 20, 22],
  [18, 28, 22],
  [17, 29, 23],
  [17, 29, 23],
  [17, 29, 23],
  [17, 29, 23],
  [16, 29, 23],
  [17, 29, 23],
];
const SURFACE = new Set([3, 6, 9]);

function track(update: (b: Belief, pawns: readonly number[]) => Belief): number[] {
  let b = spawnBelief();
  const massOnTrueCell: number[] = [];
  for (let t = 1; t < TRAIL.length; t++) {
    b = update(b, PAWNS[t - 1]);
    massOnTrueCell.push(b.get(TRAIL[t]) ?? 0);
    if (SURFACE.has(t)) b = new Map([[TRAIL[t], 1]]);
  }
  return massOnTrueCell;
}

describe("shared/sim public belief", function () {
  it("PvP belief (any legal move) never rules out the true cell on a real Sepolia PvP game", function () {
    const mass = track(beliefAfterTurnAnyMove);
    for (const [i, m] of mass.entries()) expect(m, `turn ${i + 1}`).to.be.greaterThan(0);
  });

  it("the solo bot model would rule it out (a human may stand next to a Warden)", function () {
    expect(track(beliefAfterTurn).some((m) => m === 0)).to.equal(true);
  });

  it("PvP belief stays a probability distribution over cells that are not Wardens", function () {
    const b = beliefAfterTurnAnyMove(spawnBelief(), [17, 20, 22]);
    const total = [...b.values()].reduce((a, x) => a + x, 0);
    expect(total).to.be.closeTo(1, 1e-9);
    for (const c of [17, 20, 22]) expect(b.has(c)).to.equal(false);
  });
});
