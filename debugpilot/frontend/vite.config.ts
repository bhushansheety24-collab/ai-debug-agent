import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const proxy = {
  '/api': {
    target: process.env['API_URL'] ?? 'http://localhost:3000',
    // Keeps the Host header. The API refuses changes from pages of other hosts.
    changeOrigin: false,
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The Content-Security-Policy in nginx.conf refuses embedded fonts.
  build: { assetsInlineLimit: 0 },
  server: { proxy },
  preview: { proxy },
})
