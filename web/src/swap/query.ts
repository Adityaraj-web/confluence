// `?pay=` and `?amount=`, read once and strictly. Nothing else comes from the URL.
import { TOKENS } from '../chain/constants.ts'
import { parseAmount } from '../chain/format.ts'

export const START_TEXT = '1,000'

export function parseQuery(search: string): { zeroForOne: boolean; text: string } {
  const query = new URLSearchParams(search)
  const pay = query.get('pay')
  const zeroForOne = pay !== TOKENS[1].symbol
  const amount = query.get('amount') ?? ''
  const valid = /^\d{1,15}(\.\d{1,18})?$/.test(amount) && parseAmount(amount, TOKENS[zeroForOne ? 0 : 1].decimals) !== null
  return valid && (pay === null || TOKENS.some((t) => t.symbol === pay))
    ? { zeroForOne, text: amount }
    : { zeroForOne: true, text: START_TEXT }
}
