import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { site } from './site.ts'

const proxy = {
  '/api': {
    target: process.env['API_URL'] ?? 'http://localhost:3000',
    // Keeps the Host header. The API refuses changes from pages of other hosts.
    changeOrigin: false,
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), site(process.env['SITE_URL'])],
  build: {
    // The Content-Security-Policy in nginx.conf refuses embedded fonts.
    assetsInlineLimit: 0,
    rolldownOptions: { input: ['index.html', '404.html'] },
  },
  server: { proxy },
  preview: { proxy },
})
