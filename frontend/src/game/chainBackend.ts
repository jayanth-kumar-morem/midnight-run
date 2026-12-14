// GameBackend over a real MidnightRun contract (Sepolia, or a local Hardhat node with the FHEVM mock).
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  http,
  parseEventLogs,
  toHex,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { midnightRunAbi } from '../abi/midnightRun'
import { CHAIN, NETWORK, explorerTx } from '../config'
import { getFheClient } from './fheInstance'
import {
  STATUS_NAMES,
  type DecryptResult,
  type GameBackend,
  type GameInfo,
  type Pawns,
  type ResolveResult,
  type StepResult,
  type TurnResult,
  type TxRecord,
} from './types'

type WriteName = 'startSolo' | 'createPvP' | 'moveWardens' | 'moveFugitive' | 'timeoutStep' | 'resolve'

/** Human-readable revert reason from a viem error (custom error name if the contract reverted). */
export function revertReason(e: unknown): string {
  if (e instanceof BaseError) {
    const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError)
    if (reverted instanceof ContractFunctionRevertedError) {
      return reverted.data?.errorName ?? reverted.reason ?? reverted.shortMessage
    }
    return e.shortMessage
  }
  return e instanceof Error ? e.message : String(e)
}

export class ChainBackend implements GameBackend {
  readonly kind = NETWORK
  readonly label = NETWORK === 'sepolia' ? 'Sepolia · Zama relayer' : 'Local Hardhat node · FHEVM mock'
  readonly account: Address
  private readonly pc: PublicClient
  private readonly startBlocks = new Map<bigint, bigint>()
  private decryptSession: { kp: { publicKey: string; privateKey: string }; sig: string; start: number } | null = null
  readonly contract: Address
  private readonly wallet: WalletClient
  private readonly chain: Chain

  constructor(contract: Address, wallet: WalletClient, chain: Chain) {
    if (!wallet.account) throw new Error('wallet has no account')
    this.contract = contract
    this.wallet = wallet
    this.chain = chain
    this.account = wallet.account.address
    this.pc = createPublicClient({ chain, transport: http(CHAIN.rpcUrl) }) as PublicClient
  }

  private async write(fn: WriteName, args: readonly unknown[], label: string) {
    // Simulate first: surfaces custom errors (IllegalPawnMove, NotOver, ...) before any wallet prompt.
    const { request } = await this.pc.simulateContract({
      address: this.contract,
      abi: midnightRunAbi,
      functionName: fn,
      args: args as never,
      account: this.wallet.account!,
    })
    const hash = await this.wallet.writeContract({ ...(request as object), chain: this.chain } as never)
    const receipt = await this.pc.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error(`${label} reverted (tx ${hash})`)
    const events = parseEventLogs({ abi: midnightRunAbi, logs: receipt.logs }).filter(
      (l) => l.address.toLowerCase() === this.contract.toLowerCase(),
    )
    const tx: TxRecord = { label, hash, gasUsed: receipt.gasUsed, url: explorerTx(hash), at: Date.now() }
    return { tx, events, blockNumber: receipt.blockNumber }
  }

  async startSolo() {
    const { tx, events, blockNumber } = await this.write('startSolo', [], 'startSolo')
    const ev = events.find((e) => e.eventName === 'GameStarted')
    if (!ev || ev.eventName !== 'GameStarted') throw new Error('GameStarted not emitted')
    this.startBlocks.set(ev.args.id, blockNumber)
    return { id: ev.args.id, tx }
  }

  async createPvP(wardens: Address) {
    const { tx, events, blockNumber } = await this.write('createPvP', [wardens], 'createPvP')
    const ev = events.find((e) => e.eventName === 'GameStarted')
    if (!ev || ev.eventName !== 'GameStarted') throw new Error('GameStarted not emitted')
    this.startBlocks.set(ev.args.id, blockNumber)
    return { id: ev.args.id, tx }
  }

  async moveWardens(id: bigint, to: Pawns): Promise<TurnResult> {
    const { tx, events } = await this.write('moveWardens', [id, to], `moveWardens [${to.join(',')}]`)
    let caughtHandle: Hex | null = null
    let surfacedHandle: Hex | null = null
    for (const e of events) {
      if (e.eventName === 'CatchCheck') caughtHandle = e.args.caughtHandle
      if (e.eventName === 'Surfaced') surfacedHandle = e.args.posHandle
    }
    return { tx, caughtHandle: caughtHandle ?? (await this.caughtHandle(id)), surfacedHandle }
  }

  async moveFugitive(id: bigint, dir: number): Promise<StepResult> {
    const fhe = await getFheClient()
    const input = fhe.createEncryptedInput(this.contract, this.account)
    input.add8(dir)
    const enc = await input.encrypt()
    const { tx, events } = await this.write(
      'moveFugitive',
      [id, toHex(enc.handles[0]), toHex(enc.inputProof)],
      'moveFugitive (encrypted)',
    )
    const s = events.find((e) => e.eventName === 'Surfaced')
    return { tx, surfacedHandle: s && s.eventName === 'Surfaced' ? s.args.posHandle : null }
  }

  async timeoutStep(id: bigint): Promise<StepResult> {
    const { tx, events } = await this.write('timeoutStep', [id], 'timeoutStep')
    const s = events.find((e) => e.eventName === 'Surfaced')
    return { tx, surfacedHandle: s && s.eventName === 'Surfaced' ? s.args.posHandle : null }
  }

  async resolve(id: bigint, proof: DecryptResult): Promise<ResolveResult> {
    const { tx, events } = await this.write(
      'resolve',
      [id, proof.abiEncodedClearValues, proof.decryptionProof],
      'resolve (KMS proof checked onchain)',
    )
    let status: ResolveResult['status'] = 'active'
    let trailHandles: Hex[] = []
    for (const e of events) {
      if (e.eventName === 'Resolved') status = STATUS_NAMES[e.args.status] ?? 'none'
      if (e.eventName === 'TrailRevealed') trailHandles = [...e.args.handles]
    }
    return { tx, status, trailHandles }
  }

  async getGame(id: bigint): Promise<GameInfo> {
    const g = await this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'getGame', args: [id] })
    return {
      id,
      mode: g.mode === 0 ? 'solo' : 'pvp',
      status: STATUS_NAMES[g.status] ?? 'none',
      phase: g.phase === 0 ? 'wardens' : 'fugitive',
      turn: g.turn,
      maxTurns: g.maxTurns,
      wardens: g.wardens,
      fugitive: g.fugitive,
      lastActionAt: Number(g.lastActionAt),
      pawns: [...g.pawns] as Pawns,
      trailLength: Number(g.trailLength),
    }
  }

  posHandle(id: bigint) {
    return this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'posHandle', args: [id] })
  }
  caughtHandle(id: bigint) {
    return this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'caughtHandle', args: [id] })
  }
  async trailHandles(id: bigint) {
    return [
      ...(await this.pc.readContract({
        address: this.contract,
        abi: midnightRunAbi,
        functionName: 'trailHandles',
        args: [id],
      })),
    ]
  }

  private async fromBlock(id: bigint): Promise<bigint> {
    const known = this.startBlocks.get(id)
    if (known !== undefined) return known
    // Unknown start (e.g. joined a PvP game): look back a bounded window to stay within public-RPC log limits.
    const head = await this.pc.getBlockNumber()
    return head > 45_000n ? head - 45_000n : 0n
  }

  async pawnHistory(id: bigint) {
    const logs = await this.pc.getContractEvents({
      address: this.contract,
      abi: midnightRunAbi,
      eventName: 'WardensMoved',
      args: { id },
      fromBlock: await this.fromBlock(id),
    })
    return logs.sort((a, b) => a.args.turn! - b.args.turn!).map((l) => [...l.args.pawns!])
  }

  async surfacings(id: bigint) {
    const logs = await this.pc.getContractEvents({
      address: this.contract,
      abi: midnightRunAbi,
      eventName: 'Surfaced',
      args: { id },
      fromBlock: await this.fromBlock(id),
    })
    return logs.map((l) => ({ turn: l.args.turn!, handle: l.args.posHandle! }))
  }

  async publicDecrypt(handles: Hex[]): Promise<DecryptResult> {
    const fhe = await getFheClient()
    const started = Date.now()
    let last: unknown
    // The coprocessor may still be computing a fresh handle: retry for up to 3 minutes.
    while (Date.now() - started < 180_000) {
      try {
        const r = await fhe.publicDecrypt(handles)
        return {
          clearValues: r.clearValues,
          abiEncodedClearValues: r.abiEncodedClearValues as Hex,
          decryptionProof: r.decryptionProof as Hex,
        }
      } catch (e) {
        last = e
        await new Promise((r) => setTimeout(r, 2500))
      }
    }
    throw new Error(`public decryption timed out: ${revertReason(last)}`)
  }

  async userDecrypt(handle: Hex): Promise<bigint> {
    const fhe = await getFheClient()
    const days = 1
    if (!this.decryptSession || Date.now() / 1000 - this.decryptSession.start > 20 * 3600) {
      // One EIP-712 signature per session, reused for every new position handle of this contract.
      const kp = fhe.generateKeypair()
      const start = Math.floor(Date.now() / 1000)
      const eip712 = fhe.createEIP712(kp.publicKey, [this.contract], start, days)
      const sig = await this.wallet.signTypedData({
        account: this.wallet.account!,
        domain: eip712.domain,
        types: { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification },
        primaryType: 'UserDecryptRequestVerification',
        message: eip712.message,
      } as never)
      this.decryptSession = { kp, sig, start }
    }
    const s = this.decryptSession
    const out = await fhe.userDecrypt(
      [{ handle, contractAddress: this.contract }],
      s.kp.privateKey,
      s.kp.publicKey,
      s.sig.replace('0x', ''),
      [this.contract],
      this.account,
      s.start,
      days,
    )
    return BigInt(out[handle] as bigint)
  }
}
