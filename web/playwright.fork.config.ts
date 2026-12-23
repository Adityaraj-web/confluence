// The wallet's path on a local anvil fork of Unichain. Not in CI: it needs anvil, UNICHAIN_RPC_URL and the faucet
// profile's build. Run (from web/):  set -a; . ../.env; set +a; pnpm run test:fork
import { defineConfig } from '@playwright/test'
import { SOFTWARE_GL } from './e2e/browser.ts'

export default defineConfig({
  testDir: 'e2e/fork',
  testMatch: '*.fork.ts',
  workers: 1,
  timeout: 900_000,
  expect: { timeout: 120_000 },
  use: { launchOptions: { args: SOFTWARE_GL } },
})
