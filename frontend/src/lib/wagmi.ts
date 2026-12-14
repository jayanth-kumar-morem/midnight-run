import { createConfig } from 'wagmi'
import { injected } from 'wagmi/connectors'
import { appChain, rpcTransport } from '../wallet/chains'

export const wagmiConfig = createConfig({
  chains: [appChain],
  connectors: [injected()],
  transports: { [appChain.id]: rpcTransport() },
})

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig
  }
}
