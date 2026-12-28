/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const buildSourceMaps = process.env.SENTRY_BUILD_SOURCEMAPS === 'true'
const accountGatewayProxy = process.env.VITE_ACCOUNT_GATEWAY_PROXY_TARGET

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'hhc-release-marker',
      transformIndexHtml() {
        const release = process.env.VITE_APP_RELEASE_ID
        return release && /^[a-zA-Z0-9_-]{8,100}$/.test(release)
          ? [{tag: 'meta', attrs: {name: 'hhc-app-release', content: release}, injectTo: 'head'}]
          : []
      },
    },
    tailwindcss(),
  ],
  build: { sourcemap: buildSourceMaps ? 'hidden' : false },
  server: {
    proxy: {
      '/api/account': 'http://127.0.0.1:8080',
      ...(accountGatewayProxy ? {
        '/api/operations': { target: accountGatewayProxy, changeOrigin: true, headers: { Host: 'account.alive.org.tw' } },
        '/api/statements': { target: accountGatewayProxy, changeOrigin: true, headers: { Host: 'account.alive.org.tw' } },
        '/api/engagement': { target: accountGatewayProxy, changeOrigin: true, headers: { Host: 'account.alive.org.tw' } },
      } : {}),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
