import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'e2e/.tmp']),   // e2e/.tmp = browser-test output and the test server's generated cache
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      // Core ESLint does not see identifiers used only in JSX (no eslint-plugin-react), so
      // ignore Capitalized names and `motion` (<motion.div>) to avoid false positives.
      'no-unused-vars': ['error', {
        varsIgnorePattern: '^(motion|[A-Z_])',
        argsIgnorePattern: '^(_|[A-Z])',
        caughtErrors: 'none',
      }],
    },
  },
  {
    // Browser-test harness and the Vite config: run in Node (Buffer, process), not in the browser
    files: ['e2e/**/*.{js,mjs}', 'playwright.config.js', 'vite.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
])
