import type { HandleRecord } from '../game/useWardensGame'
import type { TxRecord } from '../game/types'
import { shortHex } from '../game/types'
import { explorerAddress } from '../config'

type Props = {
  open: boolean
  onClose: () => void
  contract: string | null
  backendLabel: string
  handles: HandleRecord[]
  txs: TxRecord[]
}

export function UnderTheHood({ open, onClose, contract, backendLabel, handles, txs }: Props) {
  if (!open) return null
  const cUrl = contract ? explorerAddress(contract) : null
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="uth-title" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="uth-title">Under the hood</h2>
          <button type="button" className="btn ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <p className="muted">
          Backend: {backendLabel}
          <br />
          Contract:{' '}
          {contract ? cUrl ? <a href={cUrl} target="_blank" rel="noreferrer">{shortHex(contract)}</a> : <code>{shortHex(contract)}</code> : 'none (demo)'}
        </p>
        <h3>Ciphertext handles</h3>
        <p className="muted small">Handles are pointers to ciphertexts. Seeing one reveals nothing; the ACL decides who may decrypt.</p>
        <ul className="handle-list">
          {handles.map((h, i) => (
            <li key={`${h.handle}${i}`}>
              <span className="h-label">{h.label}</span>
              <code title={h.handle}>{shortHex(h.handle, 8)}</code>
              <span className="h-acl">{h.acl}</span>
            </li>
          ))}
        </ul>
        <h3>Transactions</h3>
        <ul className="tx-list">
          {txs.map((t) => (
            <li key={t.hash}>
              <span>{t.label}</span>
              {t.url ? (
                <a href={t.url} target="_blank" rel="noreferrer">
                  {shortHex(t.hash)} ↗
                </a>
              ) : (
                <code>{shortHex(t.hash)}</code>
              )}
              {t.gasUsed !== undefined && <span className="muted small">{t.gasUsed.toLocaleString()} gas</span>}
            </li>
          ))}
          {txs.length === 0 && <li className="muted">No transactions yet.</li>}
        </ul>
      </aside>
    </div>
  )
}
