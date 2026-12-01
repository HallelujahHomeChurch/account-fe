import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'booking',
  base: '/',
  envDir: '..',
  plugins: [react()],
  build: { outDir: '../dist-booking', emptyOutDir: true },
  server: {
    proxy: {
      '/api': process.env.VITE_BOOKING_GATEWAY_PROXY_TARGET
        ? {
            target: process.env.VITE_BOOKING_GATEWAY_PROXY_TARGET,
            changeOrigin: true,
            headers: { Host: 'booking-test.alive.org.tw' },
          }
        : 'http://127.0.0.1:8080',
    },
  },
})
