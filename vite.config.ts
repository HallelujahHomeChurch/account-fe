/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs'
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
    // Ship only the trained data and notices, never the third-party reader UI.
    {
      name: 'passport-model',
      configureServer(server) {
        server.middlewares.use('/assets/mrz-2.0.6/mrz.traineddata.gz', (_req,res) => {
          res.setHeader('Content-Type','application/octet-stream')
          res.end(readFileSync('node_modules/web-mrz-reader/public/model/mrz.traineddata.gz'))
        })
      },
      generateBundle() {
        const dir = 'assets/mrz-2.0.6/'
        this.emitFile({type:'asset',fileName:dir+'mrz.traineddata.gz',
          source:readFileSync('node_modules/web-mrz-reader/public/model/mrz.traineddata.gz')})
        this.emitFile({type:'asset',fileName:dir+'licenses.txt',source:[
          'web-mrz-reader/LICENSE','tesseract.js/LICENSE.md','tesseract.js-core/LICENSE','tesseract.js/dist/worker.min.js.LICENSE.txt'
        ].map(file=>file+'\n'+readFileSync('node_modules/'+file,'utf8')).join('\n')})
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
