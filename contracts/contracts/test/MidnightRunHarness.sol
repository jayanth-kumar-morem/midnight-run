// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {MidnightRun} from "../MidnightRun.sol";

/// @title MidnightRunHarness
/// @notice TEST ONLY. Never deployed outside the Hardhat mock.
/// @dev Places Tinsel and the Wardens on chosen cells so capture, cornering and PvP scenarios are deterministic.
///      Uses a trivially encrypted position (public by design), so it must never be used for a real game.
/// @author Jayanth Kumar
contract MidnightRunHarness is MidnightRun {
    /// @notice TEST ONLY: start a solo game with Tinsel on `cell` and the Wardens on `pawns`.
    /// @param cell Tinsel's cell.
    /// @param pawns Warden cells.
    /// @return id The new game id.
    function startSoloAt(uint8 cell, uint8[3] calldata pawns) external returns (uint256 id) {
        id = _create(Mode.Solo, msg.sender, address(0), FHE.asEuint32(uint32(1) << cell));
        games[id].pawns = pawns;
    }

    /// @notice TEST ONLY: start a PvP game (caller = fugitive) with chosen cells.
    /// @param cell Tinsel's cell.
    /// @param pawns Warden cells.
    /// @param wardens The Wardens' address.
    /// @return id The new game id.
    function startPvPAt(uint8 cell, uint8[3] calldata pawns, address wardens) external returns (uint256 id) {
        id = _create(Mode.PvP, wardens, msg.sender, FHE.asEuint32(uint32(1) << cell));
        games[id].pawns = pawns;
    }
}
