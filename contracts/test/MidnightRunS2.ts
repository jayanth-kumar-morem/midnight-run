import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import type { ContractTransactionReceipt } from "ethers";
import { ethers, fhevm } from "hardhat";

import { cellFromOneHot, dangerCells, isStepOrStay, neighbourCells } from "../../shared/grid";
import { replayGame } from "../../shared/replay";
import { MidnightRunHarness } from "../types";

type Pawns = [number, number, number];
const HCU_GLOBAL_LIMIT = 20_000_000;
const HCU_DEPTH_LIMIT = 5_000_000;
const DIR = { N: 0, E: 1, S: 2, W: 3, STAY: 4 } as const;
const STATUS = { None: 0n, Active: 1n, Caught: 2n, Escaped: 3n };
const PHASE = { Wardens: 0n, Fugitive: 1n };

// All S2 tests run on the harness, which inherits every MidnightRun function unchanged and only adds
// startSoloAt / startPvPAt for fixed starting cells.
describe("MidnightRun S2 (surfacing, resolve, trail, PvP; mock)", function () {
  let deployer: HardhatEthersSigner;
  let wardens: HardhatEthersSigner;
  let fugitive: HardhatEthersSigner;
  let other: HardhatEthersSigner;
  let game: MidnightRunHarness;
  let addr: string;
  let acl: import("ethers").Contract;

  before(async function () {
    if (!fhevm.isMock) this.skip();
    [deployer, wardens, fugitive, other] = await ethers.getSigners();
  });

  beforeEach(async function () {
    game = (await (await ethers.getContractFactory("MidnightRunHarness"))
      .connect(deployer)
      .deploy()) as MidnightRunHarness;
    addr = await game.getAddress();
    const cfg = await fhevm.getCoprocessorConfig(addr);
    acl = new ethers.Contract(
      cfg.ACLAddress,
      [
        "function isAllowed(bytes32,address) view returns (bool)",
        "function isAllowedForDecryption(bytes32) view returns (bool)",
      ],
      ethers.provider,
    );
  });

  // ------------------------------------------------------------------ helpers

  function idFrom(rc: ContractTransactionReceipt | null): bigint {
    for (const l of rc!.logs) {
      const p = game.interface.parseLog(l);
      if (p?.name === "GameStarted") return p.args.id as bigint;
    }
    throw new Error("no GameStarted");
  }
  const send = async (p: Promise<import("ethers").ContractTransactionResponse>) => (await (await p).wait())!;
  const eventsOf = (rc: ContractTransactionReceipt) =>
    rc.logs.filter((l) => l.address.toLowerCase() === addr.toLowerCase()).map((l) => game.interface.parseLog(l)!);
  const cellOf = async (handle: string) => cellFromOneHot(await fhevm.debugger.decryptEuint(FhevmType.euint32, handle));
  const posCell = async (id: bigint) => cellOf(await game.posHandle(id));
  const caughtOf = async (id: bigint) => fhevm.debugger.decryptEbool(await game.caughtHandle(id));

  const startSolo = async () => idFrom(await send(game.connect(wardens).startSolo()));
  const startSoloAt = async (cell: number, pawns: Pawns) =>
    idFrom(await send(game.connect(wardens).startSoloAt(cell, pawns)));
  const startPvPAt = async (cell: number, pawns: Pawns) =>
    idFrom(await send(game.connect(fugitive).startPvPAt(cell, pawns, wardens.address)));

  async function encDir(d: number) {
    return fhevm.createEncryptedInput(addr, fugitive.address).add8(d).encrypt();
  }
  async function moveFugitive(id: bigint, d: number) {
    const e = await encDir(d);
    return send(game.connect(fugitive).moveFugitive(id, e.handles[0], e.inputProof));
  }
  async function resolveNow(id: bigint) {
    const h = await game.caughtHandle(id);
    const res = await fhevm.publicDecrypt([h]);
    return { res, rc: await send(game.resolve(id, res.abiEncodedClearValues, res.decryptionProof)) };
  }

  // ------------------------------------------------------------------ surfacing

  describe("surfacing", function () {
    it("makes pos publicly decryptable (and emits Surfaced) only after turns 3, 6 and 9", async function () {
      const id = await startSolo(); // Wardens stay on row 0: Tinsel is never cornered there
      for (let t = 1; t <= 10; t++) {
        const rc = await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
        const h = await game.posHandle(id);
        const surf = eventsOf(rc).filter((e) => e.name === "Surfaced");
        const expectSurface = [3, 6, 9].includes(t);
        expect(await acl.isAllowedForDecryption(h)).to.eq(expectSurface, `turn ${t}`);
        expect(surf.length).to.eq(expectSurface ? 1 : 0, `turn ${t}`);
        if (expectSurface) {
          expect(surf[0].args.turn).to.eq(BigInt(t));
          expect(surf[0].args.posHandle).to.eq(h);
          const res = await fhevm.publicDecrypt([h]);
          expect(cellFromOneHot(res.clearValues[h as `0x${string}`] as bigint)).to.eq(await posCell(id));
        } else {
          let failed = false;
          await fhevm.publicDecrypt([h]).catch(() => (failed = true));
          expect(failed).to.eq(true, `pos must not be public after turn ${t}`);
        }
      }
    });

    it("a surfaced handle stays public but the next turn's handle is private again", async function () {
      const id = await startSolo();
      for (let t = 1; t <= 3; t++) await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
      const h3 = await game.posHandle(id);
      await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
      const h4 = await game.posHandle(id);
      expect(h4).to.not.eq(h3);
      expect(await acl.isAllowedForDecryption(h3)).to.eq(true);
      expect(await acl.isAllowedForDecryption(h4)).to.eq(false);
    });
  });

  // ------------------------------------------------------------------ resolve + trail

  describe("resolve and trail", function () {
    it("resolves Caught with a valid KMS proof and reveals a trail that matches every recorded position", async function () {
      // Deterministic cornering (test only): Tinsel at 30 flees to the corner 31, gets boxed in by Wardens on 30
      // and 23, then a Warden steps onto 31 on turn 4. Turn 3 is a surfacing turn.
      const id = await startSoloAt(30, [21, 28, 0]);
      const recorded = [await posCell(id)];
      const pawnsByTurn: number[][] = [];
      const surfaced: { turn: number; cell: number }[] = [];
      const plan: Pawns[] = [
        [21, 28, 0],
        [22, 29, 0],
        [23, 30, 0],
        [31, 30, 0],
      ];
      for (const pawns of plan) {
        const rc = await send(game.connect(wardens).moveWardens(id, pawns));
        pawnsByTurn.push([...pawns]);
        recorded.push(await posCell(id));
        for (const e of eventsOf(rc).filter((x) => x.name === "Surfaced"))
          surfaced.push({ turn: Number(e.args.turn), cell: await cellOf(e.args.posHandle) });
      }
      expect(recorded).to.deep.eq([30, 31, 31, 31, 31]);
      expect(surfaced).to.deep.eq([{ turn: 3, cell: 31 }]);
      expect(await caughtOf(id)).to.eq(true);

      const { rc } = await resolveNow(id);
      const ev = eventsOf(rc);
      expect(ev.find((e) => e.name === "Resolved")!.args.status).to.eq(STATUS.Caught);
      const revealed = ev.find((e) => e.name === "TrailRevealed")!.args.handles as string[];
      expect(revealed).to.deep.eq(await game.trailHandles(id));
      expect(revealed.length).to.eq(recorded.length);
      expect((await game.getGame(id)).status).to.eq(STATUS.Caught);

      // Every trail handle is now public; decrypt them in one relayer call and compare.
      for (const h of revealed) expect(await acl.isAllowedForDecryption(h)).to.eq(true);
      const dec = await fhevm.publicDecrypt(revealed);
      const trail = revealed.map((h) => cellFromOneHot(dec.clearValues[h as `0x${string}`] as bigint));
      expect(trail).to.deep.eq(recorded);

      const r = replayGame({ mode: "solo", trail, pawnsByTurn, surfaced, outcome: "caught", maxTurns: 10 });
      expect(r.ok, JSON.stringify(r.checks)).to.eq(true);
      expect(r.catchTurn).to.eq(pawnsByTurn.length);
    });

    it("resolves Escaped after the final turn when never caught; trail replay passes", async function () {
      const id = await startSolo();
      const pawnsByTurn: number[][] = [];
      for (let t = 1; t <= 10; t++) {
        await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
        pawnsByTurn.push([1, 4, 6]);
      }
      const { rc } = await resolveNow(id);
      expect(eventsOf(rc).find((e) => e.name === "Resolved")!.args.status).to.eq(STATUS.Escaped);
      const handles = await game.trailHandles(id);
      expect(handles.length).to.eq(11);
      const dec = await fhevm.publicDecrypt([...handles]);
      const trail = handles.map((h) => cellFromOneHot(dec.clearValues[h as `0x${string}`] as bigint));
      const surfaced = [3, 6, 9].map((turn) => ({ turn, cell: trail[turn] }));
      const r = replayGame({ mode: "solo", trail, pawnsByTurn, surfaced, outcome: "escaped", maxTurns: 10 });
      expect(r.ok, JSON.stringify(r.checks)).to.eq(true);
    });

    it("replay detects a tampered trail", async function () {
      const r = replayGame({
        mode: "solo",
        trail: [20, 22],
        pawnsByTurn: [[1, 4, 6]],
        surfaced: [],
        outcome: "escaped",
        maxTurns: 10,
      });
      expect(r.ok).to.eq(false);
      expect(r.checks.find((c) => c.name.startsWith("every step"))!.ok).to.eq(false);
    });

    it("reverts NotOver when not caught before the final turn", async function () {
      const id = await startSolo();
      await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
      const h = await game.caughtHandle(id);
      const res = await fhevm.publicDecrypt([h]);
      await expect(game.resolve(id, res.abiEncodedClearValues, res.decryptionProof)).to.be.revertedWithCustomError(
        game,
        "NotOver",
      );
    });

    it("rejects forged cleartexts, stale proofs and proofs from another game", async function () {
      const id = await startSoloAt(9, [1, 4, 6]);
      await send(game.connect(wardens).moveWardens(id, [9, 4, 6])); // caught
      const res = await fhevm.publicDecrypt([await game.caughtHandle(id)]);
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [false]);
      await expect(game.resolve(id, forged, res.decryptionProof)).to.be.reverted;

      // Stale: a proof for the previous turn's caught handle no longer matches the stored handle.
      await send(game.connect(wardens).moveWardens(id, [9, 4, 6]));
      await expect(game.resolve(id, res.abiEncodedClearValues, res.decryptionProof)).to.be.reverted;

      // Another game's (valid) proof does not resolve this game.
      const id2 = await startSoloAt(9, [1, 4, 6]);
      await send(game.connect(wardens).moveWardens(id2, [9, 4, 6]));
      const res2 = await fhevm.publicDecrypt([await game.caughtHandle(id2)]);
      await expect(game.resolve(id, res2.abiEncodedClearValues, res2.decryptionProof)).to.be.reverted;
      // ...but it does resolve its own game.
      await send(game.resolve(id2, res2.abiEncodedClearValues, res2.decryptionProof));
      expect((await game.getGame(id2)).status).to.eq(STATUS.Caught);
    });

    it("cannot be resolved twice, and a resolved game accepts no more moves", async function () {
      const id = await startSoloAt(9, [1, 4, 6]);
      await send(game.connect(wardens).moveWardens(id, [9, 4, 6]));
      const { res } = await resolveNow(id);
      await expect(game.resolve(id, res.abiEncodedClearValues, res.decryptionProof)).to.be.revertedWithCustomError(
        game,
        "GameNotActive",
      );
      await expect(game.connect(wardens).moveWardens(id, [9, 4, 6])).to.be.revertedWithCustomError(
        game,
        "GameNotActive",
      );
    });

    it("trail is private until resolve", async function () {
      const id = await startSolo();
      await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
      const [spawn, t1] = await game.trailHandles(id);
      expect(await acl.isAllowedForDecryption(spawn)).to.eq(false);
      expect(await acl.isAllowedForDecryption(t1)).to.eq(false);
      for (const who of [deployer, wardens, other]) expect(await acl.isAllowed(spawn, who.address)).to.eq(false);
    });
  });

  // ------------------------------------------------------------------ bot step distribution

  describe("bot step distribution", function () {
    it("is roughly uniform over N/E/S/W when all four are safe (pass 3)", async function () {
      // Tinsel at 19 (row2 col3); Wardens at 0, 7, 31 leave all four neighbours 11, 20, 27, 18 safe.
      const counts = new Map<number, number>();
      const n = 120;
      for (let i = 0; i < n; i++) {
        const id = await startSoloAt(19, [0, 7, 31]);
        await send(game.connect(wardens).moveWardens(id, [0, 7, 31]));
        const c = await posCell(id);
        counts.set(c, (counts.get(c) ?? 0) + 1);
      }
      console.log(`      from 19 (all safe): ${[...counts].map(([c, k]) => `${c}:${k}`).join(" ")} of ${n}`);
      expect([...counts.keys()].sort()).to.deep.eq([11, 18, 20, 27]);
      // Expected 30 each; old two-pass rule gave W (18) ~56%. Allow generous noise.
      for (const k of counts.values()) expect(k).to.be.within(12, 50);
    });
  });

  // ------------------------------------------------------------------ PvP

  describe("PvP", function () {
    it("createPvP: caller is the fugitive, rejects zero/self wardens, Wardens move first", async function () {
      await expect(game.connect(fugitive).createPvP(ethers.ZeroAddress)).to.be.revertedWithCustomError(
        game,
        "InvalidWardens",
      );
      await expect(game.connect(fugitive).createPvP(fugitive.address)).to.be.revertedWithCustomError(
        game,
        "InvalidWardens",
      );
      const id = idFrom(await send(game.connect(fugitive).createPvP(wardens.address)));
      const g = await game.getGame(id);
      expect(g.mode).to.eq(1n);
      expect(g.fugitive).to.eq(fugitive.address);
      expect(g.wardens).to.eq(wardens.address);
      expect(g.phase).to.eq(PHASE.Wardens);
      const cell = await posCell(id);
      expect([2, 3]).to.include(Math.floor(cell / 8));
    });

    it("only the fugitive can user-decrypt pos, on every new handle; the Wardens' player never", async function () {
      const id = idFrom(await send(game.connect(fugitive).createPvP(wardens.address)));
      for (let t = 0; t < 3; t++) {
        const h = await game.posHandle(id);
        expect(await acl.isAllowed(h, fugitive.address)).to.eq(true);
        expect(await acl.isAllowed(h, wardens.address)).to.eq(false);
        expect(await acl.isAllowed(h, deployer.address)).to.eq(false);
        const v = await fhevm.userDecryptEuint(FhevmType.euint32, h, addr, fugitive);
        expect(cellFromOneHot(v)).to.eq(await posCell(id));
        let wardenFailed = false;
        await fhevm.userDecryptEuint(FhevmType.euint32, h, addr, wardens).catch(() => (wardenFailed = true));
        expect(wardenFailed).to.eq(true);
        await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
        await moveFugitive(id, DIR.STAY);
      }
    });

    it("enforces turn order and roles", async function () {
      const id = await startPvPAt(20, [1, 4, 6]);
      const e = await encDir(DIR.N);
      await expect(game.connect(fugitive).moveFugitive(id, e.handles[0], e.inputProof)).to.be.revertedWithCustomError(
        game,
        "WrongPhase",
      );
      await send(game.connect(wardens).moveWardens(id, [9, 4, 6]));
      expect((await game.getGame(id)).phase).to.eq(PHASE.Fugitive);
      await expect(game.connect(wardens).moveWardens(id, [9, 4, 6])).to.be.revertedWithCustomError(game, "WrongPhase");
      const e2 = await fhevm.createEncryptedInput(addr, other.address).add8(DIR.N).encrypt();
      await expect(game.connect(other).moveFugitive(id, e2.handles[0], e2.inputProof)).to.be.revertedWithCustomError(
        game,
        "NotFugitive",
      );
      const solo = await startSolo();
      const e3 = await encDir(DIR.N);
      await expect(
        game.connect(fugitive).moveFugitive(solo, e3.handles[0], e3.inputProof),
      ).to.be.revertedWithCustomError(game, "NotPvP");
      await expect(game.timeoutStep(solo)).to.be.revertedWithCustomError(game, "NotPvP");
    });

    it("moves N/E/S/W and stays on 4", async function () {
      const cases: Array<[number, number]> = [
        [DIR.N, 12],
        [DIR.E, 21],
        [DIR.S, 28],
        [DIR.W, 19],
        [DIR.STAY, 20],
      ];
      for (const [d, want] of cases) {
        const id = await startPvPAt(20, [0, 7, 31]); // Tinsel at row2 col4, Wardens far away
        await send(game.connect(wardens).moveWardens(id, [0, 7, 31]));
        await moveFugitive(id, d);
        expect(await posCell(id)).to.eq(want, `dir ${d}`);
        expect((await game.getGame(id)).phase).to.eq(PHASE.Wardens);
      }
    });

    it("illegal moves (off-grid, onto a Warden, unknown value) silently stay with identical events and gas", async function () {
      const shapes: string[] = [];
      const gasUsed: bigint[] = [];
      const scenarios: Array<{ cell: number; pawns: Pawns; dir: number; want: number; label: string }> = [
        { cell: 20, pawns: [0, 7, 31], dir: DIR.E, want: 21, label: "legal E" },
        { cell: 23, pawns: [0, 7, 31], dir: DIR.E, want: 23, label: "off-grid E from col 7" },
        { cell: 24, pawns: [0, 7, 31], dir: DIR.S, want: 24, label: "off-grid S from row 3" },
        { cell: 20, pawns: [21, 7, 31], dir: DIR.E, want: 20, label: "onto a Warden" },
        { cell: 20, pawns: [0, 7, 31], dir: 9, want: 20, label: "unknown direction 9" },
      ];
      for (const s of scenarios) {
        const id = await startPvPAt(s.cell, s.pawns);
        await send(game.connect(wardens).moveWardens(id, s.pawns));
        const rc = await moveFugitive(id, s.dir);
        expect(await posCell(id)).to.eq(s.want, s.label);
        expect(await caughtOf(id)).to.eq(false, s.label);
        shapes.push(
          JSON.stringify(eventsOf(rc).map((e) => [e.name, e.args.toArray().slice(1).map(String)])), // drop id
        );
        // Calldata cost varies with the (random-looking) ciphertext handle/proof bytes; compare execution gas.
        const tx = (await ethers.provider.getTransaction(rc.hash))!;
        const data = ethers.getBytes(tx.data);
        const calldataGas = data.reduce((acc, b) => acc + (b === 0 ? 4n : 16n), 0n);
        gasUsed.push(rc.gasUsed - calldataGas);
      }
      expect(new Set(shapes).size).to.eq(1, shapes.join("\n"));
      expect(new Set(gasUsed.map(String)).size).to.eq(1, gasUsed.join(","));
    });

    it("captures in PvP and freezes the fugitive afterwards", async function () {
      const id = await startPvPAt(9, [1, 4, 6]);
      await send(game.connect(wardens).moveWardens(id, [9, 4, 6]));
      expect(await caughtOf(id)).to.eq(true);
      await moveFugitive(id, DIR.S);
      expect(await posCell(id)).to.eq(9);
      const { rc } = await resolveNow(id);
      expect(eventsOf(rc).find((e) => e.name === "Resolved")!.args.status).to.eq(STATUS.Caught);
    });

    it("surfaces after the fugitive's move on turns 3/6/9", async function () {
      const id = await startPvPAt(20, [0, 7, 31]);
      for (let t = 1; t <= 4; t++) {
        const rcW = await send(game.connect(wardens).moveWardens(id, [0, 7, 31]));
        expect(eventsOf(rcW).some((e) => e.name === "Surfaced")).to.eq(false);
        const rcF = await moveFugitive(id, DIR.STAY);
        const surf = eventsOf(rcF).filter((e) => e.name === "Surfaced");
        expect(surf.length).to.eq(t === 3 ? 1 : 0, `turn ${t}`);
        expect(await acl.isAllowedForDecryption(await game.posHandle(id))).to.eq(t === 3);
      }
    });

    it("timeoutStep only after FUGITIVE_TIMEOUT, then runs the bot step and hands the turn back", async function () {
      const id = await startPvPAt(20, [1, 4, 6]);
      await expect(game.timeoutStep(id)).to.be.revertedWithCustomError(game, "WrongPhase");
      await send(game.connect(wardens).moveWardens(id, [1, 12, 6])); // Warden right above Tinsel (20)
      await expect(game.connect(other).timeoutStep(id)).to.be.revertedWithCustomError(game, "TimeoutNotReached");
      const timeout = Number(await game.FUGITIVE_TIMEOUT());
      await time.increase(timeout - 5);
      await expect(game.connect(other).timeoutStep(id)).to.be.revertedWithCustomError(game, "TimeoutNotReached");
      await time.increase(10);
      const before = await posCell(id);
      const rc = await send(game.connect(other).timeoutStep(id));
      const after = await posCell(id);
      const names = eventsOf(rc).map((e) => e.name);
      expect(names).to.deep.eq(["FugitiveTimedOut", "FugitiveMoved"]);
      expect(isStepOrStay(before, after)).to.eq(true);
      const danger = dangerCells([1, 12, 6]);
      const safe = neighbourCells(before).filter((c) => !danger.has(c));
      expect(safe).to.include(after);
      expect((await game.getGame(id)).phase).to.eq(PHASE.Wardens);
      expect(await acl.isAllowed(await game.posHandle(id), fugitive.address)).to.eq(true);
    });

    it("plays a full PvP game to turn 10: no fugitive move after the last Wardens' turn; resolves Escaped", async function () {
      const id = await startPvPAt(20, [0, 7, 31]);
      for (let t = 1; t <= 10; t++) {
        await send(game.connect(wardens).moveWardens(id, [0, 7, 31]));
        if (t < 10) await moveFugitive(id, t % 2 ? DIR.E : DIR.W);
      }
      const g = await game.getGame(id);
      expect(g.turn).to.eq(10n);
      expect(g.phase).to.eq(PHASE.Wardens);
      expect(g.trailLength).to.eq(10n);
      await expect(game.connect(wardens).moveWardens(id, [0, 7, 31])).to.be.revertedWithCustomError(
        game,
        "NoTurnsLeft",
      );
      const { rc } = await resolveNow(id);
      expect(eventsOf(rc).find((e) => e.name === "Resolved")!.args.status).to.eq(STATUS.Escaped);
    });
  });

  // ------------------------------------------------------------------ HCU

  describe("HCU (mock-measured)", function () {
    it("PvP moveFugitive, timeoutStep, moveWardens and resolve stay under the per-tx limits", async function () {
      const id = await startPvPAt(20, [1, 4, 6]);
      const hW = fhevm.computeTransactionHCU(await send(game.connect(wardens).moveWardens(id, [9, 4, 6])));
      const rcF = await moveFugitive(id, DIR.N);
      const hF = fhevm.computeTransactionHCU(rcF);
      await send(game.connect(wardens).moveWardens(id, [9, 4, 6]));
      await time.increase(Number(await game.FUGITIVE_TIMEOUT()) + 1);
      const rcT = await send(game.connect(other).timeoutStep(id));
      const hT = fhevm.computeTransactionHCU(rcT);

      const solo = await startSoloAt(9, [1, 4, 6]);
      const rcSW = await send(game.connect(wardens).moveWardens(solo, [9, 4, 6]));
      const hSW = fhevm.computeTransactionHCU(rcSW);
      const { rc: rcR } = await resolveNow(solo);
      const hR = fhevm.computeTransactionHCU(rcR);

      const rows = [
        ["PvP moveWardens", hW, null],
        ["PvP moveFugitive", hF, rcF.gasUsed],
        ["PvP timeoutStep", hT, rcT.gasUsed],
        ["solo moveWardens", hSW, rcSW.gasUsed],
        ["resolve (trail 2)", hR, rcR.gasUsed],
      ] as const;
      for (const [name, h, gas] of rows) {
        console.log(
          `      ${name.padEnd(18)}: globalHCU=${h.globalHCU} depthHCU=${h.maxHCUDepth}${gas ? ` gas=${gas}` : ""}`,
        );
        expect(h.globalHCU).to.be.lt(HCU_GLOBAL_LIMIT);
        expect(h.maxHCUDepth).to.be.lt(HCU_DEPTH_LIMIT);
      }
    });

    it("resolve gas with a full 11-entry trail", async function () {
      const id = await startSolo();
      for (let t = 1; t <= 10; t++) await send(game.connect(wardens).moveWardens(id, [1, 4, 6]));
      const { rc } = await resolveNow(id);
      console.log(`      resolve (trail 11): gas=${rc.gasUsed}`);
      expect(rc.gasUsed).to.be.lt(1_000_000n);
    });
  });
});
