import type { Address, Hex } from 'viem'

export type BackendKind = 'sepolia' | 'localhost' | 'demo'
export type Mode = 'solo' | 'pvp'
export type Status = 'none' | 'active' | 'caught' | 'escaped'
export type Phase = 'wardens' | 'fugitive'
export type Pawns = [number, number, number]

export const STATUS_NAMES: Status[] = ['none', 'active', 'caught', 'escaped']
export const DIRS = { N: 0, E: 1, S: 2, W: 3, STAY: 4 } as const
export type Dir = (typeof DIRS)[keyof typeof DIRS]

export type TxRecord = {
  label: string
  hash: Hex
  gasUsed?: bigint
  url: string | null
  at: number
}

export type GameInfo = {
  id: bigint
  mode: Mode
  status: Status
  phase: Phase
  turn: number
  maxTurns: number
  wardens: Address
  fugitive: Address
  lastActionAt: number
  pawns: Pawns
  trailLength: number
}

export type DecryptResult = {
  clearValues: Record<string, bigint | boolean | string>
  abiEncodedClearValues: Hex
  decryptionProof: Hex
}

export type TurnResult = { tx: TxRecord; caughtHandle: Hex; surfacedHandle: Hex | null }
export type StepResult = { tx: TxRecord; surfacedHandle: Hex | null }
export type ResolveResult = { tx: TxRecord; status: Status; trailHandles: Hex[] }

/** Everything the UI needs from "the contract + the decryption service". Implemented for Sepolia (real relayer),
 *  a local Hardhat node (real contract, FHEVM mock coprocessor) and an in-browser demo (no chain at all). */
export interface GameBackend {
  readonly kind: BackendKind
  readonly label: string
  readonly account: Address
  readonly contract: Address | null
  startSolo(): Promise<{ id: bigint; tx: TxRecord }>
  createPvP(wardens: Address): Promise<{ id: bigint; tx: TxRecord }>
  moveWardens(id: bigint, to: Pawns): Promise<TurnResult>
  moveFugitive(id: bigint, dir: number): Promise<StepResult>
  timeoutStep(id: bigint): Promise<StepResult>
  resolve(id: bigint, proof: DecryptResult): Promise<ResolveResult>
  getGame(id: bigint): Promise<GameInfo>
  posHandle(id: bigint): Promise<Hex>
  caughtHandle(id: bigint): Promise<Hex>
  trailHandles(id: bigint): Promise<Hex[]>
  /** Warden pawns after each Wardens' turn, read from public WardensMoved events. */
  pawnHistory(id: bigint): Promise<number[][]>
  /** Turn numbers + handles of Surfaced events. */
  surfacings(id: bigint): Promise<{ turn: number; handle: Hex }[]>
  publicDecrypt(handles: Hex[]): Promise<DecryptResult>
  /** EIP-712 user decryption of a euint32 handle the connected account is allowed on (PvP fugitive). */
  userDecrypt(handle: Hex): Promise<bigint>
}

export function cellOf(v: bigint | boolean | string | undefined): number {
  const b = BigInt(v as bigint)
  if (b <= 0n || (b & (b - 1n)) !== 0n) throw new Error(`not a one-hot position: ${String(v)}`)
  return b.toString(2).length - 1
}

export function shortHex(h: string, n = 6): string {
  return h.length > 2 * n + 2 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h
}
