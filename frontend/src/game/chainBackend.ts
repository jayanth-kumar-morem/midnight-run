// GameBackend over a real MidnightRun contract (Sepolia, or a local Hardhat node with the FHEVM mock).
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  parseEventLogs,
  toHex,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem'
import { midnightRunAbi } from '../abi/midnightRun'
import { NETWORK, explorerTx } from '../config'
import { rpcTransport } from '../wallet/chains'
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

/** Max blocks per getLogs query, and how far back to look for a game we did not create. */
const LOG_CHUNK = 5_000n
const LOOKBACK = 45_000n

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
  /** Block of our latest receipt. Reads never go below it (see fresh()). */
  private minBlock = 0n

  constructor(contract: Address, wallet: WalletClient, chain: Chain) {
    if (!wallet.account) throw new Error('wallet has no account')
    this.contract = contract
    this.wallet = wallet
    this.chain = chain
    this.account = wallet.account.address
    this.pc = createPublicClient({ chain, transport: rpcTransport() }) as PublicClient
  }

  /**
   * Public RPCs load-balance across backends that can lag by a block or two. On Sepolia a view read right after
   * our own receipt once returned the previous turn's state. So every read, simulation and log query is pinned
   * to a block no older than our latest receipt. Errors other than a contract revert (for example a backend that
   * does not have that block yet) are retried.
   */
  private async fresh<T>(fn: (blockNumber: bigint | undefined) => Promise<T>): Promise<T> {
    let last: unknown
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        let at: bigint | undefined
        if (this.minBlock > 0n) {
          const head = await this.pc.getBlockNumber({ cacheTime: 0 })
          at = head > this.minBlock ? head : this.minBlock
        }
        return await fn(at)
      } catch (e) {
        if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError)) throw e
        last = e
        await new Promise((r) => setTimeout(r, 1500))
      }
    }
    throw last
  }

  /**
   * `nextBlock`: simulate and estimate against the pending block instead of our pinned one. Needed for calls whose
   * result depends on block.timestamp (timeoutStep): a pinned past block carries an old timestamp, and on a quiet
   * local node no new block is mined while the fugitive stalls, so the pinned call would always say
   * TimeoutNotReached.
   */
  private async write(fn: WriteName, args: readonly unknown[], label: string, nextBlock = false) {
    const at = (blockNumber: bigint | undefined) => (nextBlock ? { blockTag: 'pending' as const } : { blockNumber })
    // Simulate first: surfaces custom errors (IllegalPawnMove, NotOver, ...) before any wallet prompt.
    const { request } = await this.fresh((blockNumber) =>
      this.pc.simulateContract({
        address: this.contract,
        abi: midnightRunAbi,
        functionName: fn,
        args: args as never,
        account: this.wallet.account!,
        ...at(blockNumber),
      }),
    )
    // Estimate gas at the same pinned block and pass it explicitly. Otherwise the wallet re-estimates against its
    // RPC's "latest", which on Sepolia was once a lagging backend still holding the previous turn's handle: resolve()
    // then reverted in the estimate (KMSInvalidSigner from FHE.checkSignatures) although the proof was valid.
    const {
      blockNumber: _pinned,
      blockTag: _tag,
      ...sendable
    } = request as typeof request & { blockNumber?: bigint; blockTag?: string }
    const gas = await this.fresh((blockNumber) =>
      this.pc.estimateContractGas({
        address: this.contract,
        abi: midnightRunAbi,
        functionName: fn,
        args: args as never,
        account: this.wallet.account!,
        ...at(blockNumber),
      } as never),
    )
    const hash = await this.wallet.writeContract({
      ...(sendable as object),
      gas: (gas * 12n) / 10n,
      chain: this.chain,
    } as never)
    const receipt = await this.pc.waitForTransactionReceipt({ hash })
    if (receipt.blockNumber > this.minBlock) this.minBlock = receipt.blockNumber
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
    const { tx, events } = await this.write('timeoutStep', [id], 'timeoutStep', true)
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
    const g = await this.fresh((blockNumber) =>
      this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'getGame', args: [id], blockNumber }),
    )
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
    return this.fresh((blockNumber) =>
      this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'posHandle', args: [id], blockNumber }),
    )
  }
  caughtHandle(id: bigint) {
    return this.fresh((blockNumber) =>
      this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'caughtHandle', args: [id], blockNumber }),
    )
  }
  async trailHandles(id: bigint) {
    return [
      ...(await this.fresh((blockNumber) =>
        this.pc.readContract({ address: this.contract, abi: midnightRunAbi, functionName: 'trailHandles', args: [id], blockNumber }),
      )),
    ]
  }

  /**
   * Block where game `id` started. Known if this browser created it; otherwise (e.g. the Wardens joined a PvP game)
   * found by walking back in LOG_CHUNK windows. Public RPC backends differ in the getLogs range they accept, and a wide
   * range failed intermittently on Sepolia ("Invalid parameters"), so no query spans more than LOG_CHUNK blocks.
   */
  private async fromBlock(id: bigint): Promise<bigint> {
    const known = this.startBlocks.get(id)
    if (known !== undefined) return known
    const head = await this.pc.getBlockNumber({ cacheTime: 0 })
    const top = head > this.minBlock ? head : this.minBlock
    for (let to = top; to >= 0n && top - to < LOOKBACK; to -= LOG_CHUNK) {
      const from = to >= LOG_CHUNK ? to - LOG_CHUNK + 1n : 0n
      const logs = await this.fresh(() =>
        this.pc.getContractEvents({
          address: this.contract,
          abi: midnightRunAbi,
          eventName: 'GameStarted',
          args: { id },
          fromBlock: from,
          toBlock: to,
        }),
      )
      if (logs.length > 0 && logs[0].blockNumber !== null) {
        this.startBlocks.set(id, logs[0].blockNumber)
        return logs[0].blockNumber
      }
      if (from === 0n) break
    }
    return top > LOOKBACK ? top - LOOKBACK : 0n
  }

  /** Event query from `fromBlock` to the pinned block, split into LOG_CHUNK windows. */
  private chunked<T>(fromBlock: bigint, q: (from: bigint, to: bigint) => Promise<T[]>): Promise<T[]> {
    return this.fresh(async (pinned) => {
      const end = pinned ?? (await this.pc.getBlockNumber({ cacheTime: 0 }))
      const out: T[] = []
      for (let from = fromBlock; from <= end; from += LOG_CHUNK) {
        const to = from + LOG_CHUNK - 1n < end ? from + LOG_CHUNK - 1n : end
        out.push(...(await q(from, to)))
      }
      return out
    })
  }

  async pawnHistory(id: bigint) {
    const logs = await this.chunked(await this.fromBlock(id), (fromBlock, toBlock) =>
      this.pc.getContractEvents({
        address: this.contract,
        abi: midnightRunAbi,
        eventName: 'WardensMoved',
        args: { id },
        fromBlock,
        toBlock,
      }),
    )
    return logs.sort((a, b) => a.args.turn! - b.args.turn!).map((l) => [...l.args.pawns!])
  }

  async surfacings(id: bigint) {
    const logs = await this.chunked(await this.fromBlock(id), (fromBlock, toBlock) =>
      this.pc.getContractEvents({
        address: this.contract,
        abi: midnightRunAbi,
        eventName: 'Surfaced',
        args: { id },
        fromBlock,
        toBlock,
      }),
    )
    return logs.map((l) => ({ turn: l.args.turn!, handle: l.args.posHandle! }))
  }

  async publicDecrypt(handles: Hex[]): Promise<DecryptResult> {
    const fhe = await getFheClient()
    const started = Date.now()
    let last: unknown
    // The coprocessor may still be computing a fresh handle: retry for up to 3 minutes. Each attempt is capped at
    // 30 s: a relayer request that never answers must not leave the game stuck on "decrypting".
    while (Date.now() - started < 180_000) {
      try {
        const r = await Promise.race([
          fhe.publicDecrypt(handles),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('relayer did not answer within 30 s')), 30_000),
          ),
        ])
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
