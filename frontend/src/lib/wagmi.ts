import { createConfig, http } from 'wagmi'
import { injected } from 'wagmi/connectors'
import { appChain } from '../wallet/chains'

export const wagmiConfig = createConfig({
  chains: [appChain],
  connectors: [injected()],
  transports: { [appChain.id]: http() },
})

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig
  }
}
