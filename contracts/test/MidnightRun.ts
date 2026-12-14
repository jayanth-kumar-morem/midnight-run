import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import type { ContractTransactionResponse, Log } from "ethers";

import { cellFromOneHot, dangerCells, isStepOrStay, neighbourCells, rowOf } from "../../shared/grid";
import { MidnightRun, MidnightRunHarness } from "../types";

const HCU_GLOBAL_LIMIT = 20_000_000;
const HCU_DEPTH_LIMIT = 5_000_000;
const START_PAWNS = [1, 4, 6];

type Pawns = [number, number, number];

// Deterministic PRNG for the randomized property test (mulberry32).
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function decryptCell(game: MidnightRun, id: bigint): Promise<number> {
  // Mock-only debugger: reads the cleartext without any ACL grant (impossible on Sepolia).
  const v = await fhevm.debugger.decryptEuint(FhevmType.euint32, await game.posHandle(id));
  return cellFromOneHot(v);
}

async function decryptCaught(game: MidnightRun, id: bigint): Promise<boolean> {
  return fhevm.debugger.decryptEbool(await game.caughtHandle(id));
}

async function gameIdFrom(game: MidnightRun, tx: ContractTransactionResponse): Promise<bigint> {
  const rc = await tx.wait();
  for (const log of rc!.logs) {
    const parsed = game.interface.parseLog(log);
    if (parsed?.name === "GameStarted") return parsed.args.id as bigint;
  }
  throw new Error("no GameStarted");
}

async function pawnsOf(game: MidnightRun, id: bigint): Promise<Pawns> {
  const g = await game.getGame(id);
  return g.pawns.map(Number) as Pawns;
}

describe("MidnightRun (solo, mock)", function () {
  let deployer: HardhatEthersSigner;
  let wardens: HardhatEthersSigner;
  let other: HardhatEthersSigner;
  let game: MidnightRun;
  let gameAddr: string;
  let harness: MidnightRunHarness;

  before(async function () {
    if (!fhevm.isMock) {
      console.warn("MidnightRun mock tests only run on the Hardhat FHEVM mock");
      this.skip();
    }
    [deployer, wardens, other] = await ethers.getSigners();
  });

  beforeEach(async function () {
    game = (await (await ethers.getContractFactory("MidnightRun")).connect(deployer).deploy()) as MidnightRun;
    gameAddr = await game.getAddress();
    harness = (await (await ethers.getContractFactory("MidnightRunHarness"))
      .connect(deployer)
      .deploy()) as MidnightRunHarness;
  });

  async function start(): Promise<bigint> {
    return gameIdFrom(game, await game.connect(wardens).startSolo());
  }

  // Test-only start at a fixed cell. Switches `game` to the harness (it inherits all of MidnightRun), so the
  // rest of the test drives the same contract that holds the game.
  async function startAt(cell: number, pawns: Pawns): Promise<bigint> {
    game = harness;
    gameAddr = await harness.getAddress();
    return gameIdFrom(game, await harness.connect(wardens).startSoloAt(cell, pawns));
  }

  describe("spawn", function () {
    it("spawns on rows 2-3, one-hot, away from the Wardens, with spread", async function () {
      const seen = new Set<number>();
      const danger = dangerCells(START_PAWNS);
      for (let i = 0; i < 24; i++) {
        const id = await start();
        const cell = await decryptCell(game, id);
        expect(rowOf(cell)).to.be.oneOf([2, 3]);
        expect(danger.has(cell)).to.eq(false);
        expect(await decryptCaught(game, id)).to.eq(false);
        seen.add(cell);
      }
      // 24 draws from 16 cells: a constant/broken spawn would show 1 value.
      expect(seen.size).to.be.gte(6);
    });

    it("initialises public game state", async function () {
      const id = await start();
      const g = await game.getGame(id);
      expect(g.mode).to.eq(0n); // Solo
      expect(g.status).to.eq(1n); // Active
      expect(g.turn).to.eq(0n);
      expect(g.maxTurns).to.eq(10n);
      expect(g.wardens).to.eq(wardens.address);
      expect(g.fugitive).to.eq(ethers.ZeroAddress);
      expect(g.pawns.map(Number)).to.deep.eq(START_PAWNS);
    });
  });

  describe("pawn moves", function () {
    it("accepts stays and single orthogonal steps", async function () {
      const id = await start();
      await (await game.connect(wardens).moveWardens(id, [9, 4, 7])).wait(); // S, stay, E
      expect(await pawnsOf(game, id)).to.deep.eq([9, 4, 7]);
      await (await game.connect(wardens).moveWardens(id, [8, 3, 15])).wait(); // W, W, S
      expect(await pawnsOf(game, id)).to.deep.eq([8, 3, 15]);
      expect((await game.getGame(id)).turn).to.eq(2n);
    });

    it("rejects illegal moves", async function () {
      const id = await start();
      const bad: Array<[Pawns, string]> = [
        [[10, 4, 6], "IllegalPawnMove"], // diagonal 1 -> 10
        [[3, 4, 6], "IllegalPawnMove"], // two steps 1 -> 3
        [[1, 4, 32], "IllegalPawnMove"], // off-grid
        [[1, 4, 255], "IllegalPawnMove"], // off-grid
        [[1, 5, 5], "PawnsOverlap"], // two pawns on one cell (4 -> 5 and 6 -> 5)
      ];
      for (const [to, err] of bad) {
        await expect(game.connect(wardens).moveWardens(id, to)).to.be.revertedWithCustomError(game, err);
      }
      // Row wrap-around is not adjacency: cell 7 (row0,col7) -> cell 8 (row1,col0)
      const id2 = await startAt(20, [7, 4, 1]);
      await expect(game.connect(wardens).moveWardens(id2, [8, 4, 1])).to.be.revertedWithCustomError(
        game,
        "IllegalPawnMove",
      );
    });

    it("rejects non-wardens, unknown games and moves past maxTurns", async function () {
      const id = await start();
      await expect(game.connect(other).moveWardens(id, [1, 4, 6])).to.be.revertedWithCustomError(game, "NotWardens");
      await expect(game.connect(wardens).moveWardens(999, [1, 4, 6])).to.be.revertedWithCustomError(
        game,
        "UnknownGame",
      );
      for (let t = 0; t < 10; t++) await (await game.connect(wardens).moveWardens(id, [1, 4, 6])).wait();
      await expect(game.connect(wardens).moveWardens(id, [1, 4, 6])).to.be.revertedWithCustomError(game, "NoTurnsLeft");
    });
  });

  describe("capture", function () {
    it("sets caught when a Warden lands on Tinsel, then freezes Tinsel", async function () {
      const id = await startAt(9, [1, 4, 6]); // Tinsel at row1 col1, a Warden right above it
      await (await game.connect(wardens).moveWardens(id, [9, 4, 6])).wait();
      expect(await decryptCaught(game, id)).to.eq(true);
      expect(await decryptCell(game, id)).to.eq(9);
      // Stays caught and frozen on later turns even if the Warden walks away.
      await (await game.connect(wardens).moveWardens(id, [17, 5, 6])).wait();
      expect(await decryptCaught(game, id)).to.eq(true);
      expect(await decryptCell(game, id)).to.eq(9);
    });

    it("does not set caught on a miss", async function () {
      const id = await startAt(20, [1, 4, 6]);
      await (await game.connect(wardens).moveWardens(id, [9, 12, 14])).wait();
      expect(await decryptCaught(game, id)).to.eq(false);
    });

    it("makes the caught bit publicly decryptable and verifies the KMS proof against the stored handle", async function () {
      const id = await startAt(9, [1, 4, 6]);
      await (await game.connect(wardens).moveWardens(id, [9, 4, 6])).wait();
      const h = await game.caughtHandle(id);
      const res = await fhevm.publicDecrypt([h]);
      expect(res.clearValues[h as `0x${string}`]).to.eq(true);
      const [valid, caught] = await game.isCaughtProofValid(id, res.abiEncodedClearValues, res.decryptionProof);
      expect(valid).to.eq(true);
      expect(caught).to.eq(true);

      // Tampered cleartext is rejected.
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [false]);
      const tampered = await game.isCaughtProofValid(id, forged, res.decryptionProof).then(
        (r) => r[0],
        () => false,
      );
      expect(tampered).to.eq(false);

      // A proof for an older handle does not verify against the new stored handle.
      await (await game.connect(wardens).moveWardens(id, [9, 4, 6])).wait();
      const stale = await game.isCaughtProofValid(id, res.abiEncodedClearValues, res.decryptionProof).then(
        (r) => r[0],
        () => false,
      );
      expect(stale).to.eq(false);
    });
  });

  describe("bot step", function () {
    it("stays when cornered (every neighbour is in danger)", async function () {
      // Tinsel at 31 (row3 col7). Neighbours 30 and 23. Wardens at 22 and 29 cover both.
      const id = await startAt(31, [22, 29, 0]);
      await (await game.connect(wardens).moveWardens(id, [22, 29, 0])).wait();
      expect(await decryptCaught(game, id)).to.eq(false);
      expect(await decryptCell(game, id)).to.eq(31);
    });

    it("flees to the only safe neighbour", async function () {
      // Tinsel at 24 (row3 col0), neighbours 16 and 25. Warden at 8 -> danger {8,0,9,16}: only 25 is safe.
      const id = await startAt(24, [8, 3, 5]);
      await (await game.connect(wardens).moveWardens(id, [8, 3, 5])).wait();
      expect(await decryptCell(game, id)).to.eq(25);
    });

    it("randomized: every step is a stay or orthogonal step, never into danger, moves whenever a safe cell exists", async function () {
      const rnd = prng(0x7155e1);
      let captures = 0;
      let stays = 0;
      let moves = 0;
      for (let gi = 0; gi < 6; gi++) {
        const id = await start();
        let pawns: Pawns = [...START_PAWNS] as Pawns;
        let caughtModel = false;
        for (let t = 0; t < 10; t++) {
          const before = await decryptCell(game, id);
          // Each Warden: with p=0.6 step greedily toward Tinsel, else random legal step/stay.
          const next = [...pawns] as Pawns;
          for (let i = 0; i < 3; i++) {
            const opts = [pawns[i], ...neighbourCells(pawns[i])].filter(
              (c) => !next.some((o, j) => j < i && o === c) && !pawns.some((o, j) => j > i && o === c),
            );
            let pick = opts[Math.floor(rnd() * opts.length)];
            if (rnd() < 0.6) {
              const dist = (c: number) =>
                Math.abs((c % 8) - (before % 8)) + Math.abs(Math.floor(c / 8) - Math.floor(before / 8));
              pick = opts.reduce((a, b) => (dist(b) < dist(a) ? b : a), opts[0]);
            }
            next[i] = pick;
          }
          await (await game.connect(wardens).moveWardens(id, next)).wait();
          pawns = next;
          const after = await decryptCell(game, id);
          const caught = await decryptCaught(game, id);
          const hitNow = pawns.includes(before);
          expect(caught).to.eq(caughtModel || hitNow, "caught bit matches the plaintext model");

          if (caught) {
            expect(after).to.eq(before, "frozen once caught");
            if (!caughtModel) captures++;
          } else {
            expect(isStepOrStay(before, after)).to.eq(true, "stay or orthogonal neighbour");
            expect(pawns.includes(after)).to.eq(false, "never onto a Warden");
            const danger = dangerCells(pawns);
            const safe = neighbourCells(before).filter((c) => !danger.has(c));
            if (safe.length > 0) {
              expect(safe).to.include(after, "moves to a safe neighbour when one exists");
              moves++;
            } else {
              expect(after).to.eq(before, "stays when no safe neighbour");
              stays++;
            }
          }
          caughtModel = caught;
        }
      }
      console.log(`      randomized: ${moves} flee moves, ${stays} cornered stays, ${captures} captures`);
      expect(moves).to.be.gt(0);
    });
  });

  describe("confidentiality", function () {
    it("grants no address (deployer, wardens, others) ACL access; only the contract; caught is public, pos is not", async function () {
      const id = await start();
      await (await game.connect(wardens).moveWardens(id, [9, 12, 14])).wait();
      const cfg = await fhevm.getCoprocessorConfig(gameAddr);
      const acl = new ethers.Contract(
        cfg.ACLAddress,
        [
          "function isAllowed(bytes32,address) view returns (bool)",
          "function isAllowedForDecryption(bytes32) view returns (bool)",
        ],
        ethers.provider,
      );
      const pos = await game.posHandle(id);
      const caught = await game.caughtHandle(id);
      for (const h of [pos, caught]) {
        for (const who of [deployer, wardens, other]) {
          expect(await acl.isAllowed(h, who.address)).to.eq(false);
        }
        expect(await acl.isAllowed(h, gameAddr)).to.eq(true);
      }
      expect(await acl.isAllowedForDecryption(caught)).to.eq(true);
      expect(await acl.isAllowedForDecryption(pos)).to.eq(false);

      // Neither user decryption nor public decryption of the position works.
      let userDecryptFailed = false;
      try {
        await fhevm.userDecryptEuint(FhevmType.euint32, pos, gameAddr, deployer);
      } catch {
        userDecryptFailed = true;
      }
      expect(userDecryptFailed).to.eq(true);
      let publicDecryptFailed = false;
      try {
        await fhevm.publicDecrypt([pos]);
      } catch {
        publicDecryptFailed = true;
      }
      expect(publicDecryptFailed).to.eq(true);
    });

    it("events carry only plaintext pawns/turns and handles; a position handle appears only in Surfaced on 3/6/9", async function () {
      const expected: Record<string, string[]> = {
        GameStarted: ["id", "mode", "wardens", "fugitive", "pawns"],
        WardensMoved: ["id", "turn", "pawns"],
        FugitiveMoved: ["id", "turn"],
        CatchCheck: ["id", "turn", "caughtHandle"],
        Surfaced: ["id", "turn", "posHandle"],
      };
      const tx = await game.connect(wardens).startSolo();
      const id = await gameIdFrom(game, tx);
      const logs: Log[] = [...(await tx.wait())!.logs];
      const posHandles: string[] = [await game.posHandle(id)];
      const posValues: bigint[] = [BigInt(2 ** (await decryptCell(game, id)))];
      const moves: Pawns[] = [
        [9, 12, 14],
        [17, 20, 22],
        [18, 21, 23],
        [17, 20, 22],
      ];
      for (const to of moves) {
        logs.push(...(await (await game.connect(wardens).moveWardens(id, to)).wait())!.logs);
        posHandles.push(await game.posHandle(id));
        posValues.push(BigInt(2 ** (await decryptCell(game, id))));
      }
      const ours = logs.filter((l) => l.address.toLowerCase() === gameAddr.toLowerCase());
      expect(ours.length).to.eq(1 + moves.length * 3 + 1); // + one Surfaced (turn 3)
      for (const l of ours) {
        const parsed = game.interface.parseLog(l)!;
        expect(Object.keys(expected)).to.include(parsed.name);
        expect(parsed.fragment.inputs.map((i) => i.name)).to.deep.eq(expected[parsed.name]);
        if (parsed.name === "Surfaced") {
          // Intentional: the handle (not the value) of the position right after turn 3.
          expect(parsed.args.turn).to.eq(3n);
          expect(parsed.args.posHandle).to.eq(posHandles[3]);
          continue;
        }
        const flat = JSON.stringify(parsed.args.toArray(), (_k, v) => (typeof v === "bigint" ? v.toString() : v));
        for (const h of posHandles) expect(flat.toLowerCase()).to.not.include(h.toLowerCase().slice(2));
        // Exact field lists (above) are the real guarantee. As a belt-and-braces check, no argument equals a
        // one-hot position value; values <= 31 are skipped because ids/turns/pawn cells legitimately use them.
        for (const v of posValues.filter((x) => x > 31n)) {
          for (const a of parsed.args.toArray().flat()) {
            if (typeof a === "bigint") expect(a).to.not.eq(v);
          }
        }
      }
    });

    it("gas does not depend on the hidden position or on capture (same pawn moves, different games)", async function () {
      const moves: Pawns[] = [
        [9, 12, 14],
        [17, 20, 22],
        [18, 21, 23],
      ];
      const runs: string[] = [];
      // Five fixed hidden cells (harness) plus four random spawns; some games may end up caught.
      for (const cell of [16, 26, 31, 19, 23]) {
        const id = await startAt(cell, [1, 4, 6]);
        const gas: bigint[] = [];
        for (const to of moves) gas.push((await (await game.connect(wardens).moveWardens(id, to)).wait())!.gasUsed);
        runs.push(gas.join(","));
      }
      for (let i = 0; i < 4; i++) {
        const id = await start();
        const gas: bigint[] = [];
        for (const to of moves) gas.push((await (await game.connect(wardens).moveWardens(id, to)).wait())!.gasUsed);
        runs.push(gas.join(","));
      }
      console.log(`      moveWardens gas per turn (9 games): ${[...new Set(runs)].join(" | ")}`);
      expect(new Set(runs).size).to.eq(1);
    });
  });

  describe("HCU (mock-measured)", function () {
    it("startSolo and solo moveWardens stay under the per-tx HCU limits", async function () {
      const rcStart = (await (await game.connect(wardens).startSolo()).wait())!;
      const hStart = fhevm.computeTransactionHCU(rcStart);
      const id = await gameIdFrom(game, await game.connect(wardens).startSolo());
      const rcMove = (await (await game.connect(wardens).moveWardens(id, [9, 12, 14])).wait())!;
      const hMove = fhevm.computeTransactionHCU(rcMove);
      console.log(
        `      startSolo   : globalHCU=${hStart.globalHCU} depthHCU=${hStart.maxHCUDepth} gas=${rcStart.gasUsed}\n` +
          `      moveWardens : globalHCU=${hMove.globalHCU} depthHCU=${hMove.maxHCUDepth} gas=${rcMove.gasUsed}\n` +
          `      limits      : global ${HCU_GLOBAL_LIMIT}, depth ${HCU_DEPTH_LIMIT}`,
      );
      expect(hStart.globalHCU).to.be.lt(HCU_GLOBAL_LIMIT);
      expect(hStart.maxHCUDepth).to.be.lt(HCU_DEPTH_LIMIT);
      expect(hMove.globalHCU).to.be.lt(HCU_GLOBAL_LIMIT);
      expect(hMove.maxHCUDepth).to.be.lt(HCU_DEPTH_LIMIT);
    });
  });
});
