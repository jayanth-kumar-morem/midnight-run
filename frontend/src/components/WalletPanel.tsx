import { useEffect, useState } from 'react'
import { createPublicClient, formatEther, parseEther, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { useAccount, useConnect, useDisconnect, useSendTransaction, useSwitchChain } from 'wagmi'
import { CHAIN, GAME, NETWORK } from '../config'
import { shortHex } from '../game/types'
import { appChain, rpcTransport } from '../wallet/chains'
import { createGuestKey, forgetGuestKey } from '../wallet/guest'

export type PlayerSource = 'injected' | 'guest'

const pc = createPublicClient({ chain: appChain, transport: rpcTransport() })

function useBalance(addr: Address | null) {
  const [bal, setBal] = useState<bigint | null>(null)
  useEffect(() => {
    if (!addr) return
    let alive = true
    const load = () => pc.getBalance({ address: addr }).then((b) => alive && setBal(b)).catch(() => {})
    void load()
    const t = setInterval(load, 6000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [addr])
  return addr ? bal : null
}

type Props = {
  source: PlayerSource
  setSource: (s: PlayerSource) => void
  guestKey: Hex | null
  setGuestKey: (k: Hex | null) => void
}

export function WalletPanel({ source, setSource, guestKey, setGuestKey }: Props) {
  const { address, isConnected, chainId } = useAccount()
  const { connect, connectors, isPending } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChain } = useSwitchChain()
  const { sendTransactionAsync, isPending: funding } = useSendTransaction()
  const guestAddr = guestKey ? privateKeyToAccount(guestKey).address : null
  const injBal = useBalance(isConnected && address ? address : null)
  const guestBal = useBalance(guestAddr)
  const [note, setNote] = useState<string | null>(null)

  const fundGuest = async () => {
    if (!guestAddr) return
    setNote(null)
    try {
      await sendTransactionAsync({ to: guestAddr, value: parseEther(GAME.guestFundingEth) })
      setNote(`Sent ${GAME.guestFundingEth} ETH to your guest wallet.`)
    } catch (e) {
      setNote(e instanceof Error ? e.message.split('\n')[0] : String(e))
    }
  }

  const localFaucet = async () => {
    if (!guestAddr) return
    // Local Hardhat node only: dev RPC that sets a balance. Never available on Sepolia.
    await pc.request({ method: 'hardhat_setBalance' as never, params: [guestAddr, '0x8AC7230489E80000'] as never })
    setNote('Local faucet: 10 ETH added to the guest wallet.')
  }

  const wrongChain = isConnected && chainId !== appChain.id

  return (
    <section className="panel wallet" aria-label="Wallet">
      <div className="wallet-row">
        <label className={`wallet-opt${source === 'injected' ? ' on' : ''}`}>
          <input type="radio" name="src" checked={source === 'injected'} onChange={() => setSource('injected')} />
          <span>
            <b>Your wallet</b>
            {isConnected && address ? (
              <span className="muted small">
                {' '}
                {shortHex(address, 4)} · {injBal !== null ? `${Number(formatEther(injBal)).toFixed(4)} ETH` : '…'}
              </span>
            ) : null}
          </span>
        </label>
        {isConnected ? (
          <button type="button" className="btn ghost small" onClick={() => disconnect()}>
            Disconnect
          </button>
        ) : (
          connectors.slice(0, 1).map((c) => (
            <button key={c.uid} type="button" className="btn small" onClick={() => connect({ connector: c })} disabled={isPending}>
              Connect wallet
            </button>
          ))
        )}
      </div>
      {wrongChain && (
        <button type="button" className="btn small warnbtn" onClick={() => switchChain({ chainId: appChain.id })}>
          Switch to {CHAIN.name}
        </button>
      )}

      <div className="wallet-row">
        <label className={`wallet-opt${source === 'guest' ? ' on' : ''}`}>
          <input type="radio" name="src" checked={source === 'guest'} onChange={() => setSource('guest')} disabled={!guestKey} />
          <span>
            <b>Guest wallet</b>{' '}
            <span className="muted small">
              {guestAddr
                ? `${shortHex(guestAddr, 4)} · ${guestBal !== null ? `${Number(formatEther(guestBal)).toFixed(4)} ETH` : '…'}`
                : 'no popups per turn; key stays in this browser'}
            </span>
          </span>
        </label>
        {guestKey ? (
          <span className="row-gap">
            {NETWORK === 'localhost' ? (
              <button type="button" className="btn small" onClick={() => void localFaucet()}>
                Local faucet
              </button>
            ) : (
              <button type="button" className="btn small" onClick={() => void fundGuest()} disabled={!isConnected || funding}>
                {funding ? 'Funding…' : `Fund ${GAME.guestFundingEth} ETH`}
              </button>
            )}
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                if (confirm('Forget this guest wallet? Any ETH left in it will be lost.')) {
                  forgetGuestKey()
                  setGuestKey(null)
                  setSource('injected')
                }
              }}
            >
              Forget
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setGuestKey(createGuestKey())
              setSource('guest')
            }}
          >
            Create guest
          </button>
        )}
      </div>
      {note && <p className="muted small">{note}</p>}
    </section>
  )
}
