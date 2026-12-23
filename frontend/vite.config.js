import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { landingFiles } from './landing/pages.js'

let apiBase
export default defineConfig({
  plugins: [
    {
      name: 'early-home',
      apply: 'build',
      configResolved(config) { apiBase = config.env.VITE_API_BASE_URL },
      transformIndexHtml(html) {
        const base = apiBase
        if (base && new URL(base, 'https://echomood-app.vercel.app').origin !== 'https://sumukh25-echomood-api.hf.space') return html
        const source = readFileSync(new URL('./src/earlyHome.js', import.meta.url), 'utf8')
        return html.replace('<meta charset="UTF-8" />', tag => tag + '<script>' + source + '</script>')
      },
    },
    {
      name: 'landing-pages',
      apply: 'build',
      generateBundle() {
        for (const [fileName, source] of Object.entries(landingFiles())) this.emitFile({ type: 'asset', fileName, source })
      },
    },
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      devOptions: {
        enabled: true
      },
      includeAssets: ['favicon.ico', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        name: 'EchoMood Music',
        short_name: 'EchoMood',
        description: 'An AI-powered music recommendation platform based on your mood',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Keep the first-visit download small: large images load on demand instead of
        // competing with the app's first requests (they were ~5 MB of the precache).
        globIgnores: ['covers/**', 'logo.png', 'pwa-512x512.png'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // <== 365 days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365 // <== 365 days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
})
