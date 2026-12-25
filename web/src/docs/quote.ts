// The command on /docs: what the pool would give for 1,000 mUSDC, asked of Uniswap's own V4Quoter with empty
// hookData. Built from the addresses the site reads, so that it cannot name others.
import { ENDPOINTS, POOL_KEY, QUOTER, TOKENS } from '../chain/constants.ts'

export const QUOTE_AMOUNT = 1000n * 10n ** BigInt(TOKENS[0].decimals)
/** Unichain's own public endpoint. */
export const QUOTE_RPC = ENDPOINTS[2]!
const { currency0, currency1, fee, tickSpacing, hooks } = POOL_KEY

export const COMMAND = [
  `cast call ${QUOTER} \\`,
  '  "quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes))(uint256,uint256)" \\',
  `  "((${currency0},${currency1},${fee},${tickSpacing},${hooks}),true,${QUOTE_AMOUNT},0x)" \\`,
  `  --rpc-url ${QUOTE_RPC}`,
].join('\n')
