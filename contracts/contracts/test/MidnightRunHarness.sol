// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {MidnightRun} from "../MidnightRun.sol";

/// @dev TEST ONLY. Never deployed outside the Hardhat mock. Places Tinsel and the Wardens on chosen cells so
///      capture/cornering scenarios are deterministic. Uses a trivially encrypted position (public by design).
contract MidnightRunHarness is MidnightRun {
    function startSoloAt(uint8 cell, uint8[3] calldata pawns) external returns (uint256 id) {
        id = _create(Mode.Solo, msg.sender, address(0), FHE.asEuint32(uint32(1) << cell));
        games[id].pawns = pawns;
    }
}
