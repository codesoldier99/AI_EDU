import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/evaluation/',
  build: { outDir: 'dist-v06' },
  plugins: [react()],
  server: { proxy: { '/api/evaluation': 'http://127.0.0.1:8917' } }
})
