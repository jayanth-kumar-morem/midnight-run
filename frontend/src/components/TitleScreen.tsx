import { CHAIN, LINKS, MIDNIGHT_RUN_ADDRESS, NETWORK } from '../config'
import { Tinsel } from './Board'
import { HowItWorks } from './HowItWorks'
import type { ReactNode } from 'react'

type Props = {
  ready: boolean
  wallet: ReactNode
  onSolo: () => void
  onPvp: () => void
  onDemo: () => void
  busy: boolean
  error: string | null
}

export function TitleScreen({ ready, wallet, onSolo, onPvp, onDemo, busy, error }: Props) {
  return (
    <main className="screen title">
      <section className="hero">
        <div className="hero-art" aria-hidden="true">
          <svg viewBox="0 0 220 160">
            <defs>
              <radialGradient id="moon">
                <stop offset="0%" stopColor="#fff8dc" />
                <stop offset="100%" stopColor="#fff8dc" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="170" cy="36" r="34" fill="url(#moon)" />
            <circle cx="170" cy="36" r="16" fill="#fff8dc" />
            <path d="M0 130 L30 100 L60 130 L60 160 L0 160Z M50 140 L85 108 L120 140 L120 160 L50 160Z M110 135 L150 98 L190 135 L190 160 L110 160Z M180 140 L205 115 L220 128 L220 160 L180 160Z" fill="#1b2747" />
            <path d="M24 106 L30 100 L36 106Z M80 113 L85 108 L90 113Z M145 103 L150 98 L155 103Z" fill="#eef4ff" />
            <Tinsel x={112} y={76} scale={1.6} />
          </svg>
        </div>
        <div className="hero-text">
          <p className="kicker">Zama FHEVM · Christmas Eve</p>
          <h1>
            Midnight Run
            <span>Catch the Tinsel Thief</span>
          </h1>
          <p className="story">
            Tinsel the soot-sprite has stolen the town star and is hiding somewhere in the city. No wallet is allowed
            to decrypt where, not even the developer who deployed the game. Move three Lantern Wardens to close the net. Tinsel surfaces
            only on turns 3, 6 and 9, and the contract tells the world one bit per turn: <i>caught or not</i>. When it
            is over, the whole escape route is decrypted and replayed, so you can check Tinsel never cheated.
          </p>
          <div className="cta">
            <button type="button" className="btn primary big" onClick={onSolo} disabled={!ready || busy}>
              {busy ? 'Starting…' : 'Play solo (10 turns)'}
            </button>
            <button type="button" className="btn big" onClick={onPvp} disabled={!ready || busy}>
              PvP (2 browsers)
            </button>
            <button type="button" className="btn ghost" onClick={onDemo} disabled={busy}>
              Try the demo (no wallet, no chain)
            </button>
          </div>
          {error && <p className="error">{error}</p>}
          {!MIDNIGHT_RUN_ADDRESS && (
            <p className="notice">
              The {CHAIN.name} contract is not deployed yet. The demo runs the same rules in your browser with no
              encryption.
            </p>
          )}
          {wallet}
        </div>
      </section>

      <HowItWorks />

      <section className="panel faucet">
        <h2>Need test ETH?</h2>
        <p>
          {NETWORK === 'sepolia' ? (
            <>
              Midnight Run runs on the Sepolia testnet. A full solo round is at most 12 transactions. Grab free
              Sepolia ETH from{' '}
              {LINKS.faucets.map((f, i) => (
                <span key={f.url}>
                  {i > 0 && ' or '}
                  <a href={f.url} target="_blank" rel="noreferrer">
                    {f.name}
                  </a>
                </span>
              ))}
              , then fund a guest wallet so you are not asked to sign every turn.
            </>
          ) : (
            <>Local development network: use the local faucet button in the wallet panel.</>
          )}{' '}
          Testnet only. No real money, no prizes.
        </p>
      </section>
    </main>
  )
}
