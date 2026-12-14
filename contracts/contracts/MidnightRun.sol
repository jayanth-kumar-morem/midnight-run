// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {GridMasks} from "./GridMasks.sol";

/// @title Midnight Run: Catch the Tinsel Thief
/// @author Jayanth Kumar
/// @notice Tinsel hides on an 8x4 grid as an encrypted one-hot euint32. Three Lantern Wardens (plaintext pawns)
///         hunt it. The contract checks captures on the ciphertext and publishes one bit per turn (`caught`).
///         Tinsel surfaces (its position is made publicly decryptable) on turns 3, 6 and 9. When the game is
///         resolved, the whole trail is made publicly decryptable so anyone can replay and check every step.
///
///         Solo: the contract is the fugitive. It moves Tinsel with FHE randomness, and no address (deployer
///         included) is granted ACL access to the position: `FHE.allowThis` only.
///         PvP: a human fugitive steers Tinsel with encrypted directions and is the only address granted
///         `FHE.allow` on the position. The Wardens' player never is.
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
    /// @dev Whose move it is. Solo games are always `Wardens` (Tinsel steps inside the Wardens' tx).
    enum Phase {
        Wardens,
        Fugitive
    }

    struct Game {
        Mode mode;
        Status status;
        Phase phase;
        uint8 turn;
        uint8 maxTurns;
        address wardens;
        address fugitive; // address(0) in solo
        uint64 lastActionAt;
        uint8[3] pawns;
        euint32 pos; // one-hot, bit i = cell i
        ebool caught; // OR of every capture check so far; publicly decryptable after each Wardens' turn
        euint32[] trail; // trail[0] = spawn, then pos after every fugitive step; public only after resolve
    }

    /// @notice Read-only snapshot of a game's public (plaintext) state.
    struct GameInfo {
        Mode mode;
        Status status;
        Phase phase;
        uint8 turn;
        uint8 maxTurns;
        address wardens;
        address fugitive;
        uint64 lastActionAt;
        uint8[3] pawns;
        uint256 trailLength;
    }

    /// @notice Wardens' turns per game. Tinsel escapes if not caught by the end of turn 10.
    uint8 public constant MAX_TURNS = 10;
    /// @notice After this many seconds without a PvP fugitive move, anyone may trigger the bot step.
    uint64 public constant FUGITIVE_TIMEOUT = 180;

    /// @notice Id the next created game will get (ids start at 1).
    uint256 public nextGameId = 1;
    mapping(uint256 id => Game game) internal games;

    // Events: plaintext pawns/turns and opaque handles only. Never a position, direction, hit/miss or no-op flag.
    /// @notice A game was created.
    /// @param id Game id.
    /// @param mode Solo or PvP.
    /// @param wardens Address that moves the Wardens.
    /// @param fugitive PvP fugitive address; address(0) in solo.
    /// @param pawns Starting Warden cells.
    event GameStarted(uint256 indexed id, Mode mode, address indexed wardens, address fugitive, uint8[3] pawns);
    /// @notice The Wardens moved (plaintext cells).
    /// @param id Game id.
    /// @param turn Turn number after the move (1..10).
    /// @param pawns New Warden cells.
    event WardensMoved(uint256 indexed id, uint8 turn, uint8[3] pawns);
    /// @notice Tinsel took its (encrypted) step. Emitted the same way for a move, a stay and a silent no-op.
    /// @param id Game id.
    /// @param turn Current turn.
    event FugitiveMoved(uint256 indexed id, uint8 turn);
    /// @notice PvP: the fugitive stalled and `timeoutStep` made Tinsel take the bot step.
    /// @param id Game id.
    /// @param turn Current turn.
    event FugitiveTimedOut(uint256 indexed id, uint8 turn);
    /// @notice The accumulated caught bit after a Wardens' move. Its handle is publicly decryptable.
    /// @param id Game id.
    /// @param turn Turn of the check.
    /// @param caughtHandle Handle of the encrypted caught bit (ebool).
    event CatchCheck(uint256 indexed id, uint8 turn, bytes32 caughtHandle);
    /// @notice Tinsel surfaced: this position handle is publicly decryptable.
    /// @param id Game id.
    /// @param turn Surfacing turn (3, 6 or 9).
    /// @param posHandle Handle of the one-hot position after that turn.
    event Surfaced(uint256 indexed id, uint8 turn, bytes32 posHandle);
    /// @notice The game ended with a verified proof of the caught bit.
    /// @param id Game id.
    /// @param status Caught or Escaped.
    event Resolved(uint256 indexed id, Status status);
    /// @notice Every trail handle (spawn first) is now publicly decryptable, for replay checks.
    /// @param id Game id.
    /// @param handles Trail handles in order.
    event TrailRevealed(uint256 indexed id, bytes32[] handles);

    // Errors depend on plaintext state only.
    error UnknownGame(uint256 id);
    error GameNotActive(uint256 id);
    error NotWardens(uint256 id);
    error NotFugitive(uint256 id);
    error NotPvP(uint256 id);
    error WrongPhase(uint256 id);
    error NoTurnsLeft(uint256 id);
    error NotOver(uint256 id);
    error TimeoutNotReached(uint256 id, uint64 readyAt);
    error InvalidWardens();
    error IllegalPawnMove(uint8 pawn, uint8 from, uint8 to);
    error PawnsOverlap();

    /// @notice Lantern Wardens start on row 0.
    /// @return p The three starting cells (1, 4, 6).
    function startPawns() public pure returns (uint8[3] memory p) {
        p[0] = 1;
        p[1] = 4;
        p[2] = 6;
    }

    /// @notice True on the turns where Tinsel surfaces (its position after that turn becomes public).
    /// @param turn Turn number.
    /// @return True for turns 3, 6 and 9.
    function isSurfaceTurn(uint8 turn) public pure returns (bool) {
        return turn == 3 || turn == 6 || turn == 9;
    }

    // ------------------------------------------------------------------------------------------------ start

    /// @notice Start a solo game: the caller controls the three Wardens, the contract hides Tinsel.
    /// @return id The new game id.
    function startSolo() external returns (uint256 id) {
        id = _create(Mode.Solo, msg.sender, address(0), _spawn());
    }

    /// @notice Start a PvP game: the caller is the fugitive (Tinsel), `wardens` controls the three Wardens.
    /// @dev The spawn is random (not chosen by the fugitive) so it is uniform over rows 2-3 as in solo.
    /// @param wardens The other player's address; must not be the caller or address(0).
    /// @return id The new game id.
    function createPvP(address wardens) external returns (uint256 id) {
        if (wardens == address(0) || wardens == msg.sender) revert InvalidWardens();
        id = _create(Mode.PvP, wardens, msg.sender, _spawn());
    }

    // ------------------------------------------------------------------------------------------------ moves

    /// @notice Move the three Wardens (each: stay or one orthogonal step), then run the capture check. In solo,
    ///         Tinsel's flee-biased random step follows in the same transaction; in PvP the fugitive moves next.
    /// @param id Game id.
    /// @param to New cells for Wardens 0, 1 and 2 (no overlaps). Reverts IllegalPawnMove / PawnsOverlap otherwise.
    function moveWardens(uint256 id, uint8[3] calldata to) external {
        Game storage g = _active(id);
        if (msg.sender != g.wardens) revert NotWardens(id);
        if (g.phase != Phase.Wardens) revert WrongPhase(id);
        if (g.turn >= g.maxTurns) revert NoTurnsLeft(id);

        _checkPawnMoves(g.pawns, to);
        uint8[3] memory p = to;
        g.pawns = p;
        uint8 turn = ++g.turn;
        g.lastActionAt = uint64(block.timestamp);

        // Capture check: did any Warden land on Tinsel?
        ebool caught = FHE.or(g.caught, FHE.ne(FHE.and(g.pos, GridMasks.pawnMask(p)), uint32(0)));
        g.caught = FHE.allowThis(caught);
        FHE.makePubliclyDecryptable(caught);

        emit WardensMoved(id, turn, p);
        emit CatchCheck(id, turn, FHE.toBytes32(caught));

        if (g.mode == Mode.Solo) {
            _commitStep(g, id, _botStep(g.pos, GridMasks.dangerMask(p)));
        } else if (turn < g.maxTurns) {
            g.phase = Phase.Fugitive; // after the last Wardens' turn the game only awaits `resolve`
        }
    }

    /// @notice PvP: the fugitive moves Tinsel with an encrypted direction (0 N, 1 E, 2 S, 3 W, 4 stay).
    /// @dev An off-grid step, a step onto a Warden or any other value silently becomes a stay. The tx, its gas and
    ///      its events are identical either way, so observers cannot tell a no-op from a move.
    /// @param id Game id.
    /// @param dir Encrypted direction (externalEuint8 from the relayer SDK, bound to this contract and the caller).
    /// @param inputProof The input proof returned with `dir`.
    function moveFugitive(uint256 id, externalEuint8 dir, bytes calldata inputProof) external {
        Game storage g = _active(id);
        if (g.mode != Mode.PvP) revert NotPvP(id);
        if (msg.sender != g.fugitive) revert NotFugitive(id);
        if (g.phase != Phase.Fugitive) revert WrongPhase(id);

        euint8 d = FHE.fromExternal(dir, inputProof);
        euint32 pos = g.pos;
        euint32[4] memory cand = _candidates(pos); // N, E, S, W
        uint32 free = ~GridMasks.pawnMask(g.pawns);
        euint32 chosen = pos;
        for (uint8 k = 0; k < 4; k++) {
            ebool legal = FHE.ne(FHE.and(cand[k], free), uint32(0)); // on-grid and not onto a Warden
            chosen = FHE.select(FHE.and(FHE.eq(d, k), legal), cand[k], chosen);
        }
        _commitStep(g, id, chosen);
    }

    /// @notice PvP: if the fugitive has not moved within FUGITIVE_TIMEOUT, anyone can make Tinsel take the same
    ///         flee-biased random step the solo bot uses.
    /// @param id Game id.
    function timeoutStep(uint256 id) external {
        Game storage g = _active(id);
        if (g.mode != Mode.PvP) revert NotPvP(id);
        if (g.phase != Phase.Fugitive) revert WrongPhase(id);
        uint64 readyAt = g.lastActionAt + FUGITIVE_TIMEOUT;
        if (block.timestamp < readyAt) revert TimeoutNotReached(id, readyAt);
        emit FugitiveTimedOut(id, g.turn);
        _commitStep(g, id, _botStep(g.pos, GridMasks.dangerMask(g.pawns)));
    }

    // ------------------------------------------------------------------------------------------------ resolve

    /// @notice End the game with a KMS-signed public decryption of the current `caught` bit.
    /// @param id Game id.
    /// @param abiEncodedCleartexts `abi.encode(bool caught)` as returned by the relayer (`abiEncodedClearValues`).
    /// @param decryptionProof The relayer's `decryptionProof` for exactly the current caught handle.
    /// @dev The handle list is built from storage, so a proof for another game, an earlier turn (stale handle) or a
    ///      forged cleartext fails `FHE.checkSignatures`. Status leaves `Active` exactly once (no replay).
    ///      caught -> Caught; not caught on the final turn -> Escaped; otherwise reverts NotOver.
    ///      On end every trail handle is made publicly decryptable.
    function resolve(uint256 id, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external {
        Game storage g = _active(id);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(g.caught);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        bool caught = abi.decode(abiEncodedCleartexts, (bool));

        Status s;
        if (caught) s = Status.Caught;
        else if (g.turn >= g.maxTurns) s = Status.Escaped;
        else revert NotOver(id);
        g.status = s;
        g.lastActionAt = uint64(block.timestamp);

        uint256 n = g.trail.length;
        bytes32[] memory trail = new bytes32[](n);
        for (uint256 i = 0; i < n; i++) {
            FHE.makePubliclyDecryptable(g.trail[i]);
            trail[i] = FHE.toBytes32(g.trail[i]);
        }
        emit Resolved(id, s);
        emit TrailRevealed(id, trail);
    }

    // ------------------------------------------------------------------------------------------------ views

    /// @notice Public (plaintext) state of a game. All-zero for an unknown id.
    /// @param id Game id.
    /// @return info Mode, status, phase, turn, players, last action time, Warden cells and trail length.
    function getGame(uint256 id) external view returns (GameInfo memory info) {
        Game storage g = games[id];
        info = GameInfo({
            mode: g.mode,
            status: g.status,
            phase: g.phase,
            turn: g.turn,
            maxTurns: g.maxTurns,
            wardens: g.wardens,
            fugitive: g.fugitive,
            lastActionAt: g.lastActionAt,
            pawns: g.pawns,
            trailLength: g.trail.length
        });
    }

    /// @notice Current position handle. Solo: nobody can decrypt it. PvP: only the fugitive (user decryption).
    ///         Publicly decryptable only on surfacing turns (that exact handle) and, via the trail, after resolve.
    /// @param id Game id.
    /// @return Handle of the encrypted one-hot position (euint32).
    function posHandle(uint256 id) external view returns (bytes32) {
        return FHE.toBytes32(games[id].pos);
    }

    /// @notice Accumulated caught bit handle; publicly decryptable after each Wardens' turn.
    /// @param id Game id.
    /// @return Handle of the encrypted caught bit (ebool).
    function caughtHandle(uint256 id) external view returns (bytes32) {
        return FHE.toBytes32(games[id].caught);
    }

    /// @notice All trail handles (spawn first). Publicly decryptable only once the game is resolved.
    /// @param id Game id.
    /// @return out Trail handles in order: spawn, then the position after each of Tinsel's steps.
    function trailHandles(uint256 id) external view returns (bytes32[] memory out) {
        euint32[] storage t = games[id].trail;
        out = new bytes32[](t.length);
        for (uint256 i = 0; i < t.length; i++) out[i] = FHE.toBytes32(t[i]);
    }

    /// @notice Preflight for `resolve`: checks a relayer result for the current caught handle without a tx.
    /// @param id Game id.
    /// @param abiEncodedCleartexts `abi.encode(bool caught)` from the relayer.
    /// @param decryptionProof The relayer's KMS signatures.
    /// @return valid True if the KMS signatures match the current caught handle and cleartext.
    /// @return caught The decrypted bit (false when `valid` is false).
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

    // ------------------------------------------------------------------------------------------------ internals

    /// @dev 1 << (16 + rand[0,16)): uniform over the 16 cells of rows 2-3, out of reach of the row-0 Wardens.
    function _spawn() internal returns (euint32) {
        return FHE.shl(FHE.asEuint32(1), FHE.add(FHE.randEuint8(16), uint8(16)));
    }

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
        g.pos = _grant(g, pos);
        g.trail.push(g.pos);
        g.caught = FHE.allowThis(FHE.asEbool(false));
        emit GameStarted(id, mode, wardens, fugitive, p);
    }

    /// @dev Store Tinsel's step: freeze if caught, grant ACL, extend the trail, surface on 3/6/9.
    function _commitStep(Game storage g, uint256 id, euint32 next) internal {
        euint32 pos = _grant(g, FHE.select(g.caught, g.pos, next));
        g.pos = pos;
        g.trail.push(pos);
        uint8 turn = g.turn;
        if (g.mode == Mode.PvP) {
            g.phase = Phase.Wardens;
            g.lastActionAt = uint64(block.timestamp);
        }
        emit FugitiveMoved(id, turn);
        if (isSurfaceTurn(turn)) {
            FHE.makePubliclyDecryptable(pos);
            emit Surfaced(id, turn, FHE.toBytes32(pos));
        }
    }

    /// @dev ACL for a new position handle: the contract always; the fugitive only in PvP. Never the Wardens.
    function _grant(Game storage g, euint32 pos) internal returns (euint32) {
        FHE.allowThis(pos);
        if (g.mode == Mode.PvP) FHE.allow(pos, g.fugitive);
        return pos;
    }

    /// @dev Each Warden stays or takes one orthogonal step inside the grid; no two Wardens share a cell.
    function _checkPawnMoves(uint8[3] memory from, uint8[3] calldata to) internal pure {
        for (uint8 i = 0; i < 3; i++) {
            if (!GridMasks.isStepOrStay(from[i], to[i])) revert IllegalPawnMove(i, from[i], to[i]);
        }
        if (to[0] == to[1] || to[0] == to[2] || to[1] == to[2]) revert PawnsOverlap();
    }

    function _active(uint256 id) internal view returns (Game storage g) {
        g = games[id];
        if (g.status == Status.None) revert UnknownGame(id);
        if (g.status != Status.Active) revert GameNotActive(id);
    }

    /// @dev Neighbour candidates N, E, S, W via plaintext-masked scalar shifts. An off-grid step gives 0.
    function _candidates(euint32 pos) internal returns (euint32[4] memory c) {
        c[0] = FHE.shr(FHE.and(pos, GridMasks.NOT_ROW0), uint8(8)); // N
        c[1] = FHE.shl(FHE.and(pos, GridMasks.NOT_COL7), uint8(1)); // E
        c[2] = FHE.shl(FHE.and(pos, GridMasks.NOT_ROW3), uint8(8)); // S
        c[3] = FHE.shr(FHE.and(pos, GridMasks.NOT_COL0), uint8(1)); // W
    }

    /// @dev Flee-biased random step. A candidate is "safe" if it lies outside the danger mask (Warden cells and
    ///      their neighbours). One encrypted random byte r drives three passes:
    ///        pass 1: the last safe candidate (so Tinsel moves whenever any safe cell exists, else stays);
    ///        pass 2: overridden by each safe candidate whose bit (r >> (k + 2)) & 1 is set;
    ///        pass 3: overridden by candidate (r & 3) if it is safe.
    ///      With all four directions safe the step is uniform (pass 3); when some are blocked, the fallback
    ///      passes favour later candidates in N, E, S, W order. Biased overall; not uniform.
    function _botStep(euint32 pos, uint32 danger) internal returns (euint32 chosen) {
        uint32 safeCells = ~danger;
        euint32[4] memory cand = _candidates(pos);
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
            ebool b = FHE.ne(FHE.and(r, uint8(1 << (k + 2))), uint8(0));
            chosen = FHE.select(FHE.and(safe[k], b), cand[k], chosen);
        }
        euint8 pick = FHE.and(r, uint8(3));
        for (uint8 k = 0; k < 4; k++) {
            chosen = FHE.select(FHE.and(safe[k], FHE.eq(pick, k)), cand[k], chosen);
        }
    }
}
