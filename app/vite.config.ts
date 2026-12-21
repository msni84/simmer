import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// the dashboard server the dev page talks to; SIMMER_API points it at another one
const api = process.env.SIMMER_API || 'http://127.0.0.1:8771'

export default defineConfig({
  plugins: [react()],
  base: '/',
  server: { proxy: Object.fromEntries(['/api', '/files', '/logo.svg', '/avatars'].map(p => [p, api])) },
  build: {
    outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 700,
    // @react-three/postprocessing's barrel pulls in n8ao, which isn't marked side-effect free; only Bloom is used
    rolldownOptions: { treeshake: { moduleSideEffects: [{ test: /node_modules[\\/]n8ao[\\/]/, sideEffects: false }] } },
  },
})
