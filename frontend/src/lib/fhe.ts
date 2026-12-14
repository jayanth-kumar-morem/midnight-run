// Lazy-loaded Zama relayer SDK instance (Sepolia). The WASM is only fetched when first needed.
// API per docs/API-NOTES.md (§ Relayer SDK).
import type { FhevmInstance } from '@zama-fhe/relayer-sdk/web'

let instancePromise: Promise<FhevmInstance> | null = null

export function getFheInstance(provider: unknown): Promise<FhevmInstance> {
  if (!instancePromise) {
    instancePromise = (async () => {
      const { initSDK, createInstance, SepoliaConfig } = await import('@zama-fhe/relayer-sdk/web')
      await initSDK()
      return createInstance({ ...SepoliaConfig, network: provider as never })
    })()
    instancePromise.catch(() => {
      instancePromise = null
    })
  }
  return instancePromise
}
