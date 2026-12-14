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
})
