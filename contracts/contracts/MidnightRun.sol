// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {GridMasks} from "./GridMasks.sol";

/// @title Midnight Run: Catch the Tinsel Thief (S1 spike: solo core)
/// @notice Tinsel hides on an 8x4 grid as an encrypted one-hot euint32. In solo mode the contract is both the
///         hider and the referee: it moves Tinsel with FHE randomness and checks captures, and no address
///         (deployer included) is ever granted decrypt access to the position. Only the accumulated `caught`
///         bit is made publicly decryptable after every Wardens' turn.
contract MidnightRun is ZamaEthereumConfig {
    enum Mode {
        Solo,
        PvP
    }
    enum Status {
        None,
        Active,
        Caught,
        Escaped
    }

    struct Game {
        Mode mode;
        Status status;
        uint8 turn;
        uint8 maxTurns;
        address wardens;
        address fugitive; // address(0) in solo
        uint64 lastActionAt;
        uint8[3] pawns;
        euint32 pos; // one-hot, bit i = cell i; ACL: this contract only
        ebool caught; // OR of every capture check so far; publicly decryptable after each turn
    }

    uint8 public constant MAX_TURNS = 10;

    uint256 public nextGameId = 1;
    mapping(uint256 id => Game game) internal games;

    // Events: plaintext pawns/turns and opaque handles only. Never a position, direction, hit/miss or no-op flag.
    event GameStarted(uint256 indexed id, Mode mode, address indexed wardens, address fugitive, uint8[3] pawns);
    event WardensMoved(uint256 indexed id, uint8 turn, uint8[3] pawns);
    event FugitiveMoved(uint256 indexed id, uint8 turn);
    event CatchCheck(uint256 indexed id, uint8 turn, bytes32 caughtHandle);

    // Errors depend on plaintext state only.
    error UnknownGame(uint256 id);
    error GameNotActive(uint256 id);
    error NotWardens(uint256 id);
    error NoTurnsLeft(uint256 id);
    error IllegalPawnMove(uint8 pawn, uint8 from, uint8 to);
    error PawnsOverlap();

    /// @notice Lantern Wardens start on row 0.
    function startPawns() public pure returns (uint8[3] memory p) {
        p[0] = 1;
        p[1] = 4;
        p[2] = 6;
    }

    // ---------------------------------------------------------------- solo

    /// @notice Start a solo game: the caller controls the three Wardens, the contract hides Tinsel.
    /// @dev Spawn = 1 << (16 + rand[0,16)): uniform over the 16 cells of rows 2-3, out of reach of row 0.
    function startSolo() external returns (uint256 id) {
        euint8 r = FHE.randEuint8(16);
        euint32 pos = FHE.shl(FHE.asEuint32(1), FHE.add(r, uint8(16)));
        id = _create(Mode.Solo, msg.sender, address(0), pos);
    }

    /// @notice Move the three Wardens (each: stay or one orthogonal step), then run the capture check and, in
    ///         solo, Tinsel's flee-biased random step in the same transaction.
    function moveWardens(uint256 id, uint8[3] calldata to) external {
        Game storage g = _active(id);
        if (msg.sender != g.wardens) revert NotWardens(id);
        if (g.turn >= g.maxTurns) revert NoTurnsLeft(id);

        uint8[3] memory p = g.pawns;
        for (uint8 i = 0; i < 3; i++) {
            if (!GridMasks.isStepOrStay(p[i], to[i])) revert IllegalPawnMove(i, p[i], to[i]);
        }
        if (to[0] == to[1] || to[0] == to[2] || to[1] == to[2]) revert PawnsOverlap();
        p = to;
        g.pawns = p;
        uint8 turn = ++g.turn;
        g.lastActionAt = uint64(block.timestamp);

        // Capture check: did any Warden land on Tinsel?
        ebool hit = FHE.ne(FHE.and(g.pos, GridMasks.pawnMask(p)), uint32(0));
        ebool caught = FHE.or(g.caught, hit);

        // Tinsel's step (solo). Frozen once caught.
        euint32 pos = g.pos;
        if (g.mode == Mode.Solo) {
            euint32 next = _botStep(pos, GridMasks.dangerMask(p));
            pos = FHE.select(caught, pos, next);
        }

        g.pos = FHE.allowThis(pos);
        g.caught = FHE.allowThis(caught);
        FHE.makePubliclyDecryptable(caught);

        emit WardensMoved(id, turn, p);
        emit FugitiveMoved(id, turn);
        emit CatchCheck(id, turn, FHE.toBytes32(caught));
    }

    // ---------------------------------------------------------------- views (handles only)

    function getGame(
        uint256 id
    )
        external
        view
        returns (
            Mode mode,
            Status status,
            uint8 turn,
            uint8 maxTurns,
            address wardens,
            address fugitive,
            uint64 lastActionAt,
            uint8[3] memory pawns
        )
    {
        Game storage g = games[id];
        return (g.mode, g.status, g.turn, g.maxTurns, g.wardens, g.fugitive, g.lastActionAt, g.pawns);
    }

    /// @notice Current position handle. Nobody can decrypt it (ACL: this contract only).
    function posHandle(uint256 id) external view returns (bytes32) {
        return FHE.toBytes32(games[id].pos);
    }

    /// @notice Accumulated caught bit handle; publicly decryptable after each Wardens' turn.
    function caughtHandle(uint256 id) external view returns (bytes32) {
        return FHE.toBytes32(games[id].caught);
    }

    /// @notice Spike helper: verify a relayer public-decryption result for the current caught handle.
    /// @dev The handle is read from storage, so a proof for another handle/turn cannot be substituted.
    ///      S2 replaces this with a state-changing `resolve` that uses FHE.checkSignatures.
    function isCaughtProofValid(
        uint256 id,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external view returns (bool valid, bool caught) {
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(games[id].caught);
        valid = FHE.isPublicDecryptionResultValid(handles, abiEncodedCleartexts, decryptionProof);
        if (valid) caught = abi.decode(abiEncodedCleartexts, (bool));
    }

    // ---------------------------------------------------------------- internals

    function _create(Mode mode, address wardens, address fugitive, euint32 pos) internal returns (uint256 id) {
        id = nextGameId++;
        Game storage g = games[id];
        g.mode = mode;
        g.status = Status.Active;
        g.maxTurns = MAX_TURNS;
        g.wardens = wardens;
        g.fugitive = fugitive;
        g.lastActionAt = uint64(block.timestamp);
        uint8[3] memory p = startPawns();
        g.pawns = p;
        g.pos = FHE.allowThis(pos);
        g.caught = FHE.allowThis(FHE.asEbool(false));
        emit GameStarted(id, mode, wardens, fugitive, p);
    }

    function _active(uint256 id) internal view returns (Game storage g) {
        g = games[id];
        if (g.status == Status.None) revert UnknownGame(id);
        if (g.status != Status.Active) revert GameNotActive(id);
    }

    /// @dev Flee-biased random step. Candidates E, W, S, N via plaintext-masked shifts (an edge gives 0).
    ///      A candidate is "safe" if it lies outside the danger mask (Warden cells + their neighbours).
    ///      Pass 1 picks some safe candidate if any exists (else stay); pass 2 overrides it with each safe
    ///      candidate whose random bit is set. Result: a random safe step, or a stay if none is safe.
    ///      Biased by construction (later candidates win ties); not uniform.
    function _botStep(euint32 pos, uint32 danger) internal returns (euint32 chosen) {
        uint32 safeCells = ~danger;
        euint32[4] memory cand;
        cand[0] = FHE.shl(FHE.and(pos, GridMasks.NOT_COL7), uint8(1)); // E
        cand[1] = FHE.shr(FHE.and(pos, GridMasks.NOT_COL0), uint8(1)); // W
        cand[2] = FHE.shl(FHE.and(pos, GridMasks.NOT_ROW3), uint8(8)); // S
        cand[3] = FHE.shr(FHE.and(pos, GridMasks.NOT_ROW0), uint8(8)); // N

        ebool[4] memory safe;
        for (uint256 k = 0; k < 4; k++) {
            safe[k] = FHE.ne(FHE.and(cand[k], safeCells), uint32(0));
        }

        euint8 r = FHE.randEuint8();
        chosen = pos;
        for (uint256 k = 0; k < 4; k++) {
            chosen = FHE.select(safe[k], cand[k], chosen);
        }
        for (uint256 k = 0; k < 4; k++) {
            ebool b = FHE.ne(FHE.and(r, uint8(1 << k)), uint8(0));
            chosen = FHE.select(FHE.and(safe[k], b), cand[k], chosen);
        }
    }
}
