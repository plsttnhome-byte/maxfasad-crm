/// <reference types="vitest/config" />
import { readdirSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The newest migration this build was made with — written into every backup, so a restore knows
// which version of the database schema the data belongs to.
const latestMigration =
  readdirSync(fileURLToPath(new URL('./supabase/migrations', import.meta.url)))
    .filter((f) => /^\d{14}_.+\.sql$/.test(f))
    .sort()
    .at(-1)
    ?.replace(/\.sql$/, '') ?? ''

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __LATEST_MIGRATION__: JSON.stringify(latestMigration),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
