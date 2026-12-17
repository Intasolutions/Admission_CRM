import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Vendor groups: stable, long-cacheable chunks that only load where needed.
// Pages are split per route by React.lazy in App.jsx.
const vendorGroups = [
  {
    name: 'react-vendor',
    test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
    priority: 40,
  },
  {
    // recharts and its dependency tree (d3, redux toolkit, immer, ...): Dashboard pages only
    name: 'charts',
    test: /[\\/]node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|@reduxjs|redux|redux-thunk|react-redux|reselect|immer|es-toolkit|decimal\.js-light|eventemitter3|tiny-invariant|use-sync-external-store|react-is)[\\/]/,
    priority: 30,
  },
  {
    name: 'motion',
    test: /[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/,
    priority: 20,
  },
  {
    // One icon chunk instead of ~40 sub-1 KB per-icon chunks
    name: 'icons',
    test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
    priority: 10,
  },
]

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The browser tests set this so their dev server keeps its own dependency cache (see playwright.config.js)
  ...(process.env.VITE_CACHE_DIR ? { cacheDir: process.env.VITE_CACHE_DIR } : {}),
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: vendorGroups,
        },
      },
    },
  },
})
