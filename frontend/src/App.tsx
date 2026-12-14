import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Hex } from 'viem'
import { useAccount, useWalletClient } from 'wagmi'
import { EndScreen } from './components/EndScreen'
import { FugitiveScreen, PvpLobby } from './components/Pvp'
import { TitleScreen } from './components/TitleScreen'
import { WalletPanel, type PlayerSource } from './components/WalletPanel'
import { WardensScreen, type EndPayload } from './components/WardensScreen'
import { CHAIN, MIDNIGHT_RUN_ADDRESS } from './config'
import { ChainBackend, revertReason } from './game/chainBackend'
import { DemoBackend } from './game/demoBackend'
import type { GameBackend, TxRecord } from './game/types'
import { appChain } from './wallet/chains'
import { guestWalletClient, loadGuestKey } from './wallet/guest'

type Screen =
  | { name: 'title' }
  | { name: 'solo'; id: bigint; startTx?: TxRecord }
  | { name: 'pvp-lobby' }
  | { name: 'fugitive'; id: bigint }
  | { name: 'pvp-wardens'; id: bigint }
  | { name: 'end'; id: bigint; payload: EndPayload }

const params = new URLSearchParams(window.location.search)
const DEFAULT_SEED = Date.now() % 1e9

function Snow() {
  return (
    <div className="snow" aria-hidden="true">
      {Array.from({ length: 36 }, (_, i) => (
        <span key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i * 0.73) % 9}s`, animationDuration: `${8 + (i % 7)}s` }} />
      ))}
    </div>
  )
}

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'title' })
  const [demo, setDemo] = useState(params.get('demo') === '1')
  const [source, setSource] = useState<PlayerSource>(() => (loadGuestKey() ? 'guest' : 'injected'))
  const [guestKey, setGuestKey] = useState<Hex | null>(() => loadGuestKey())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { isConnected, chainId } = useAccount()
  const { data: injectedClient } = useWalletClient()

  // The demo backend holds its games in memory: keep it stable across wallet changes.
  const demoBackend = useMemo(
    () =>
      demo ? new DemoBackend(Number(params.get('seed') ?? DEFAULT_SEED), params.get('fast') === '1' ? 150 : 650) : null,
    [demo],
  )
  const chainBackend = useMemo(() => {
    if (!MIDNIGHT_RUN_ADDRESS) return null
    if (source === 'guest' && guestKey) return new ChainBackend(MIDNIGHT_RUN_ADDRESS, guestWalletClient(guestKey), appChain)
    if (source === 'injected' && isConnected && injectedClient && chainId === appChain.id)
      return new ChainBackend(MIDNIGHT_RUN_ADDRESS, injectedClient, appChain)
    return null
  }, [source, guestKey, isConnected, injectedClient, chainId])
  const backend: GameBackend | null = demoBackend ?? chainBackend

  useEffect(() => {
    if (params.get('demo') === '1' && params.get('autostart') === 'solo' && backend && screen.name === 'title') {
      void (async () => {
        const { id, tx } = await backend.startSolo()
        setScreen({ name: 'solo', id, startTx: tx })
      })()
    }
  }, [backend, screen.name])

  const toTitle = useCallback(() => setScreen({ name: 'title' }), [])
  const onEnd = useCallback(
    (id: bigint) => (payload: EndPayload) => setScreen({ name: 'end', id, payload }),
    [],
  )

  const startSolo = async () => {
    if (!backend) return
    setBusy(true)
    setError(null)
    try {
      const { id, tx } = await backend.startSolo()
      setScreen({ name: 'solo', id, startTx: tx })
    } catch (e) {
      setError(revertReason(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app">
      <Snow />
      <nav className="topbar">
        <button type="button" className="brand" onClick={toTitle}>
          <span className="star" aria-hidden="true">★</span> Midnight Run
        </button>
        <span className={`net ${backend?.kind ?? (demo ? 'demo' : 'none')}`}>
          {backend ? backend.label : demo ? 'Demo mode' : `${CHAIN.name} · not connected`}
        </span>
        {demo && (
          <button type="button" className="btn link small" onClick={() => (setDemo(false), toTitle())}>
            Exit demo
          </button>
        )}
      </nav>
      {demo && <div className="demo-banner">Demo mode: same rules, played in your browser. No chain, no encryption, nothing is verified onchain.</div>}

      {screen.name === 'title' && (
        <TitleScreen
          ready={backend !== null}
          busy={busy}
          error={error}
          onSolo={() => void startSolo()}
          onPvp={() => setScreen({ name: 'pvp-lobby' })}
          onDemo={() => setDemo(true)}
          wallet={
            demo ? null : (
              <WalletPanel source={source} setSource={setSource} guestKey={guestKey} setGuestKey={setGuestKey} />
            )
          }
        />
      )}
      {backend && screen.name === 'solo' && (
        <WardensScreen
          key={`s${screen.id}`}
          backend={backend}
          gameId={screen.id}
          startTx={screen.startTx}
          onEnd={onEnd(screen.id)}
          onQuit={toTitle}
        />
      )}
      {backend && screen.name === 'pvp-wardens' && (
        <WardensScreen key={`w${screen.id}`} backend={backend} gameId={screen.id} onEnd={onEnd(screen.id)} onQuit={toTitle} />
      )}
      {backend && screen.name === 'pvp-lobby' && (
        <PvpLobby
          backend={backend}
          onBack={toTitle}
          onFugitive={(id) => setScreen({ name: 'fugitive', id })}
          onWardens={(id) => setScreen({ name: 'pvp-wardens', id })}
        />
      )}
      {backend && screen.name === 'fugitive' && (
        <FugitiveScreen key={`f${screen.id}`} backend={backend} gameId={screen.id} onEnd={onEnd(screen.id)} onQuit={toTitle} />
      )}
      {backend && screen.name === 'end' && (
        <EndScreen key={`e${screen.id}`} backend={backend} gameId={screen.id} payload={screen.payload} onAgain={toTitle} />
      )}
      {!backend && screen.name !== 'title' && (
        <main className="screen center">
          <p>Wallet disconnected.</p>
          <button type="button" className="btn" onClick={toTitle}>
            Back to title
          </button>
        </main>
      )}
      <footer className="foot muted small">
        Testnet game built on Zama FHEVM. No real money. Tinsel and the Lantern Wardens are original characters.
      </footer>
    </div>
  )
}
