import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The relayer SDK loads tfhe/kms WASM via `new URL(..., import.meta.url)`;
  // pre-bundling would break those relative URLs in dev.
  optimizeDeps: {
    exclude: ['@zama-fhe/relayer-sdk'],
  },
  resolve: {
    alias: {
      // @fhevm/mock-utils (local-node mode only) imports KmsEIP712/TKMSPkeKeypair from the Node build,
      // which loads node-tfhe/node-tkms via fs. The web build exports the same names for the browser.
      '@zama-fhe/relayer-sdk/node': '@zama-fhe/relayer-sdk/web',
    },
  },
})
