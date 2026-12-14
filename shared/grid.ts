// Plaintext 8x4 grid helpers shared by contract tests/scripts and the frontend (trail replay).
// Mirrors contracts/contracts/GridMasks.sol. Cell index i = row * 8 + col; positions are one-hot uint32.

export const COLS = 8;
export const ROWS = 4;
export const CELLS = 32;

export const NOT_COL0 = 0xfefefefe;
export const NOT_COL7 = 0x7f7f7f7f;
export const NOT_ROW0 = 0xffffff00;
export const NOT_ROW3 = 0x00ffffff;
export const ROWS_2_3 = 0xffff0000;

export const rowOf = (cell: number): number => Math.floor(cell / COLS);
export const colOf = (cell: number): number => cell % COLS;
export const bit = (cell: number): number => 2 ** cell; // avoids 32-bit sign issues of `1 << 31`

/** Orthogonal neighbour cells of `cell` (no wrap-around). */
export function neighbourCells(cell: number): number[] {
  const r = rowOf(cell);
  const c = colOf(cell);
  const out: number[] = [];
  if (c < COLS - 1) out.push(cell + 1); // E
  if (c > 0) out.push(cell - 1); // W
  if (r < ROWS - 1) out.push(cell + COLS); // S
  if (r > 0) out.push(cell - COLS); // N
  return out;
}

export function isStepOrStay(from: number, to: number): boolean {
  return (
    to >= 0 && to < CELLS && (from === to || neighbourCells(from).includes(to))
  );
}

/** Pawn cells and their neighbours. */
export function dangerCells(pawns: readonly number[]): Set<number> {
  const s = new Set<number>();
  for (const p of pawns) {
    s.add(p);
    for (const n of neighbourCells(p)) s.add(n);
  }
  return s;
}

/** Decode a one-hot position; throws if not exactly one bit set in 0..31. */
export function cellFromOneHot(v: bigint): number {
  if (v <= 0n || v >= 1n << 32n || (v & (v - 1n)) !== 0n)
    throw new Error(`not one-hot: ${v}`);
  return v.toString(2).length - 1;
}
