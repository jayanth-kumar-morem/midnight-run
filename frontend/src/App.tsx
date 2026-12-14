import { useState } from 'react'
import { useAccount, useConnect, useDisconnect } from 'wagmi'
import { getFheInstance } from './lib/fhe'

function App() {
  const { address, isConnected } = useAccount()
  const { connect, connectors } = useConnect()
  const { disconnect } = useDisconnect()
  const [fheStatus, setFheStatus] = useState('not loaded')

  async function initFhe() {
    setFheStatus('loading…')
    try {
      await getFheInstance((window as unknown as { ethereum?: unknown }).ethereum)
      setFheStatus('ready')
    } catch (e) {
      setFheStatus(`error: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return (
    <main>
      <h1>Midnight Run: Catch the Tinsel Thief</h1>
      <p>Scaffold (S0). Game UI comes in S3.</p>
      {isConnected ? (
        <p>
          Connected: <code>{address}</code>{' '}
          <button type="button" onClick={() => disconnect()}>
            Disconnect
          </button>
        </p>
      ) : (
        connectors.map((c) => (
          <button type="button" key={c.uid} onClick={() => connect({ connector: c })}>
            Connect {c.name}
          </button>
        ))
      )}
      <p>
        FHE relayer SDK: {fheStatus}{' '}
        <button type="button" onClick={initFhe}>
          Init FHE
        </button>
      </p>
    </main>
  )
}

export default App
