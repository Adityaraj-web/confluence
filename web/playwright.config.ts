import { defineConfig } from '@playwright/test'
import { SOFTWARE_GL } from './e2e/browser.ts'
import { testDeployments } from './e2e/deployments.ts'
import { TEST_FAUCET } from './test/fixtures/rpc.ts'

// Built into dist-e2e and served on its own port, so a `pnpm preview` that is running is left alone.
const URL = 'http://localhost:4178'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  workers: 1,
  use: { baseURL: URL, launchOptions: { args: SOFTWARE_GL } },
  webServer: {
    command: 'pnpm exec vite build --outDir dist-e2e && pnpm exec vite build --mode inside --outDir dist-e2e && pnpm exec vite preview --outDir dist-e2e --port 4178 --strictPort',
    // Ready when vite says so. With `url`, Playwright first probes the port, and under WSL a closed port times out
    // instead of refusing: two minutes a run.
    wait: { stdout: /Local/ },
    // No faucet is recorded yet: the build under test has one of its own.
    env: { CONFLUENCE_DEPLOYMENTS: testDeployments(TEST_FAUCET, 'e2e') },
    timeout: 120_000,
  },
})
