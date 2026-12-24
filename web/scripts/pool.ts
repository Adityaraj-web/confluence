// Where the demo pool stands, and at most one swap that puts it back (spec finding 6). Read-only: it prints a mint
// command and a link for you to use; it signs and sends nothing. POOL_RPC_URL points it at another node (a fork).
// Run: pnpm --dir web pool
import { TOKEN_DEPLOYER, TOKENS } from '../src/chain/constants.ts'
import { trimmed } from '../src/chain/format.ts'
import { CENTRE_TICK, readPool } from './poolState.ts'

const { value: now, block } = await readPool(process.env.POOL_RPC_URL)
const { state, makerTick, advice } = now
console.log(`block ${block.toLocaleString('en-US')}`)
console.log(`pool tick ${state.tick} (centre ${CENTRE_TICK}); the maker’s own price is at tick ${makerTick}`)
console.log(`maker: ${state.status === 0 ? 'in' : `out, status ${state.status}`}`)

if (advice.kind === 'fine') console.log('Nothing to do.')
else if (advice.kind === 'unknown') console.log(`No advice: ${advice.why}.`)
else if (advice.kind === 'wait')
  console.log(`Wait about ${advice.seconds} s for the average to catch up, then run this again. No swap.`)
else if (advice.kind === 'repair') {
  const pay = TOKENS[advice.zeroForOne ? 0 : 1]
  const amount = trimmed(advice.amount, pay.decimals, pay.decimals).replaceAll(',', '')
  console.log(`Swap ${amount} ${pay.symbol}.`)
  console.log('1. Mint it to the wallet you will swap from (only the token’s deployer can):')
  console.log(`   cast send ${pay.address} "mint(address,uint256)" <your wallet> ${advice.amount} \\`)
  console.log(`     --rpc-url "$UNICHAIN_RPC_URL" --account confluence-deployer   # ${TOKEN_DEPLOYER}`)
  console.log(`2. Swap it on the page: /swap?pay=${pay.symbol}&amount=${amount}`)
  console.log('Then run this again.')
}
