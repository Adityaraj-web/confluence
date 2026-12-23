// A copy of deployments/unichain.json with a faucet in it, for a test build (CONFLUENCE_DEPLOYMENTS, D-86).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function testDeployments(faucet: string, name: string): string {
  const real = JSON.parse(readFileSync(new URL('../../deployments/unichain.json', import.meta.url), 'utf8'))
  real.demo.faucet = { address: faucet }
  const folder = new URL('../node_modules/.tmp/', import.meta.url)
  mkdirSync(folder, { recursive: true })
  const file = new URL(`deployments.${name}.json`, folder)
  writeFileSync(file, JSON.stringify(real, null, 2))
  return fileURLToPath(file)
}
