// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title GridMasks
/// @notice Plaintext helpers for the 8x4 Midnight Run board.
/// @dev Cell index `i = row * 8 + col` (row 0..3, col 0..7). A position is one-hot: bit `i` of a uint32.
///      Everything here is plaintext and public: masks for edges, neighbourhoods and Warden "danger" cells.
/// @author Jayanth Kumar
library GridMasks {
    uint8 internal constant COLS = 8;
    uint8 internal constant ROWS = 4;
    uint8 internal constant CELLS = 32;

    /// @dev Cells that may move West (not in column 0) / East (not in column 7).
    uint32 internal constant NOT_COL0 = 0xFEFEFEFE;
    uint32 internal constant NOT_COL7 = 0x7F7F7F7F;
    /// @dev Cells that may move North (not in row 0) / South (not in row 3).
    uint32 internal constant NOT_ROW0 = 0xFFFFFF00;
    uint32 internal constant NOT_ROW3 = 0x00FFFFFF;
    /// @dev Rows 2-3: the fugitive's spawn area (bits 16..31).
    uint32 internal constant ROWS_2_3 = 0xFFFF0000;

    function bit(uint8 cell) internal pure returns (uint32) {
        return uint32(1) << cell;
    }

    /// @notice Orthogonal neighbours of `cell` inside the grid (no wrap-around).
    /// @param cell Cell index 0..31.
    /// @return m One-hot mask of the neighbours.
    function neighbours(uint8 cell) internal pure returns (uint32 m) {
        uint32 b = bit(cell);
        m = ((b & NOT_COL7) << 1) | ((b & NOT_COL0) >> 1) | ((b & NOT_ROW3) << 8) | ((b & NOT_ROW0) >> 8);
    }

    /// @notice True if `to` equals `from` (stay) or is an orthogonal neighbour of it.
    /// @param from Current cell.
    /// @param to Target cell.
    /// @return True for a stay or a one-step orthogonal move inside the grid.
    function isStepOrStay(uint8 from, uint8 to) internal pure returns (bool) {
        if (to >= CELLS) return false;
        return from == to || (neighbours(from) & bit(to)) != 0;
    }

    /// @notice One-hot mask of the three pawn cells.
    /// @param pawns Warden cells.
    /// @return Mask with the three pawn bits set.
    function pawnMask(uint8[3] memory pawns) internal pure returns (uint32) {
        return bit(pawns[0]) | bit(pawns[1]) | bit(pawns[2]);
    }

    /// @notice Pawn cells plus their orthogonal neighbours: where the fugitive must not step.
    /// @param pawns Warden cells.
    /// @return m Danger mask.
    function dangerMask(uint8[3] memory pawns) internal pure returns (uint32 m) {
        for (uint256 i = 0; i < 3; i++) {
            m |= bit(pawns[i]) | neighbours(pawns[i]);
        }
    }
}
