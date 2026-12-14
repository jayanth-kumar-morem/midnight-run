// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {MidnightRun} from "../MidnightRun.sol";

/// @title MidnightRunHarness
/// @notice TEST ONLY. Never deployed outside the Hardhat mock.
/// @dev Places Tinsel and the Wardens on chosen cells so capture, cornering and PvP scenarios are deterministic.
///      Uses a trivially encrypted position (public by design), so it must never be used for a real game.
contract MidnightRunHarness is MidnightRun {
    function startSoloAt(uint8 cell, uint8[3] calldata pawns) external returns (uint256 id) {
        id = _create(Mode.Solo, msg.sender, address(0), FHE.asEuint32(uint32(1) << cell));
        games[id].pawns = pawns;
    }

    function startPvPAt(uint8 cell, uint8[3] calldata pawns, address wardens) external returns (uint256 id) {
        id = _create(Mode.PvP, wardens, msg.sender, FHE.asEuint32(uint32(1) << cell));
        games[id].pawns = pawns;
    }
}
